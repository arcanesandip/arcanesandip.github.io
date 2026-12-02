"""
GitHub portfolio scanner

Why:
- Fetch pinned GitHub repos, extract a first README image, generate
    WebP thumbnails and produce an atomic `projects.json` payload consumed
    by the static site. The atomic write prevents partially-written JSON
    when the process is interrupted.

Failure boundaries and tradeoffs:
- GitHub API failures are fatal to avoid writing an incomplete project list.
- Medium feed failures retain the most recently generated articles.
"""

import requests
import re
import json
import os
import sys
import tempfile
import xml.etree.ElementTree as ET
import hashlib
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from requests.exceptions import RequestException
from PIL import Image
from io import BytesIO

# 1. SETTINGS
USERNAME = "arcanesandip"
PINNED_REPOS = ["cisco-networking-labs", "collaboration", "dotfiles"]
LANGUAGE_SUMMARY = ["HTML", "Lua", "Python", "JavaScript"]
MEDIUM_FEED_URL = f"https://medium.com/feed/@{USERNAME}"
MEDIUM_ARTICLE_LIMIT = 2
CONTENT_NAMESPACE = "{http://purl.org/rss/1.0/modules/content/}encoded"

# Base folder paths relative to this script
BASE_DIR = os.path.abspath(os.path.dirname(__file__))
IMG_DIR = os.path.join(BASE_DIR, "..", "public", "assets", "project-thumbs")
PROFILE_PATH = os.path.join(BASE_DIR, "..", "public", "assets", "profile.webp")
os.makedirs(IMG_DIR, exist_ok=True)

# Fetch Token from GitHub Actions Environment securely
GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN")

def file_digest(path):
    """Return a stable hash for an existing file, or None when it is absent."""
    try:
        with open(path, "rb") as file:
            return hashlib.sha256(file.read()).hexdigest()
    except FileNotFoundError:
        return None

def asset_digests():
    """Capture generated profile and project-thumbnail file state."""
    digests = {"profile": file_digest(PROFILE_PATH)}
    try:
        for filename in sorted(os.listdir(IMG_DIR)):
            if filename.endswith(".webp"):
                digests[filename] = file_digest(os.path.join(IMG_DIR, filename))
    except FileNotFoundError:
        pass
    return digests

def get_auth_headers():
    """Generates proper headers for GitHub API authentication."""
    headers = {"Accept": "application/vnd.github+json"}
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return headers

def fetch_medium_articles():
    """Fetch the latest articles and summaries from the Medium RSS feed."""
    try:
        response = requests.get(MEDIUM_FEED_URL, timeout=15)
        response.raise_for_status()
        channel = ET.fromstring(response.content).find("channel")
        if channel is None:
            raise ValueError("Medium RSS feed has no channel element")
    except (RequestException, ET.ParseError, ValueError) as e:
        print(f"Warning: Could not fetch Medium articles: {e}")
        return None

    articles = []
    for item in channel.findall("item")[:MEDIUM_ARTICLE_LIMIT]:
        title = item.findtext("title", "").strip()
        url = item.findtext("link", "").split("?", 1)[0].strip()
        published = item.findtext("pubDate", "").strip()
        content = item.findtext(CONTENT_NAMESPACE) or item.findtext("description", "")
        paragraphs = re.findall(r"<p[^>]*>(.*?)</p>", content, flags=re.IGNORECASE | re.DOTALL)
        summary_source = paragraphs[0] if paragraphs else content
        summary = unescape(re.sub(r"<[^>]+>", " ", summary_source))
        summary = re.sub(r"\s+", " ", summary).strip()
        if len(summary) > 240:
            summary = summary[:237].rsplit(" ", 1)[0] + "..."

        try:
            published_at = parsedate_to_datetime(published).date().isoformat()
        except (TypeError, ValueError):
            print(f"Warning: Skipping Medium article with invalid publication date: {title}")
            continue

        if title and url:
            articles.append({
                "title": title,
                "url": url,
                "published_at": published_at,
                "summary": summary
            })

    return articles

def load_existing_articles():
    """Keep the last known Medium data if the feed is temporarily unavailable."""
    existing_path = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'projects.json'))
    try:
        with open(existing_path, encoding="utf-8") as existing_file:
            existing_data = json.load(existing_file)
    except FileNotFoundError:
        return []
    except (OSError, json.JSONDecodeError) as e:
        print(f"Warning: Could not preserve existing Medium articles: {e}")
        return []

    articles = existing_data.get("articles", []) if isinstance(existing_data, dict) else []
    if not isinstance(articles, list):
        print("Warning: Existing Medium article data is invalid; using an empty list.")
        return []
    return articles

def get_image_from_readme(repo_name):
    """Checks main and master branches for the first image in README."""
    headers = get_auth_headers()
    for branch in ['main', 'master']:
        url = f"https://raw.githubusercontent.com/{USERNAME}/{repo_name}/{branch}/README.md"
        try:
            # Added authentication headers to raw file reads as well
            res = requests.get(url, timeout=10, headers=headers)
            if res.status_code == 200:
                md_images = re.findall(r'!\[.*?\]\((.*?)\)', res.text)
                html_images = re.findall(r'<img [^>]*src="([^"]+)"', res.text)
                found = md_images + html_images
                
                if found:
                    img_url = found[0]
                    if not img_url.startswith("http"):
                        img_url = img_url.lstrip('./')
                        img_url = f"https://raw.githubusercontent.com/{USERNAME}/{repo_name}/{branch}/{img_url}"
                    # GitHub user-attachments URLs may require proper headers
                    elif "github.com/user-attachments" in img_url:
                        # Ensure we're using the correct URL format
                        if not img_url.endswith(("?raw=true", "&raw=true")):
                            img_url = img_url + "?raw=true"
                    return img_url
        except Exception as e:
            print(f"    ! Error fetching README for {repo_name} on {branch}: {e}")
            continue
    return None

def process_and_save_image(url, repo_name):
    """Downloads, resizes to 16:9, and converts image to WebP (Desktop & Mobile)."""
    try:
        print(f"    -> Downloading image for {repo_name}...")
        print(f"       URL: {url}")
        
        headers = {'User-Agent': 'Mozilla/5.0'}
        # If accessing raw assets belonging to the user repo, pass auth token
        if GITHUB_TOKEN and "github" in url:
            headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"

        response = requests.get(url, timeout=15, headers=headers)
        response.raise_for_status()
        img = Image.open(BytesIO(response.content))
        img = img.convert("RGB")
        print(f"       Downloaded: {img.format} {img.size}")

        # Define sizes: (suffix, width, height)
        sizes = [("_desktop", 800, 450), ("_mobile", 400, 225)]
        paths = {}

        for suffix, target_w, target_h in sizes:
            try:
                print(f"       Processing {suffix.replace('_', '')}...")
                img_w, img_h = img.size
                img_aspect = img_w / img_h
                target_aspect = target_w / target_h

                if img_aspect > target_aspect:
                    new_h = target_h
                    new_w = int(target_h * img_aspect)
                else:
                    new_w = target_w
                    new_h = int(target_w / img_aspect)

                thumb = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
                left = (new_w - target_w) / 2
                top = (new_h - target_h) / 2
                right = (new_w + target_w) / 2
                bottom = (new_h + target_h) / 2
                thumb = thumb.crop((left, top, right, bottom))

                filename = f"{repo_name}{suffix}.webp"
                save_path = os.path.join(IMG_DIR, filename)
                thumb.save(save_path, "WEBP", quality=80)
                paths[suffix.replace("_", "")] = f"./public/assets/project-thumbs/{filename}"
                print(f"       ✓ Saved: {filename}")
            except Exception as e:
                print(f"       ! Error processing {suffix}: {e}")
                continue
        
        return paths if paths else None
    except Exception as e:
        print(f"    X Error downloading image: {e}")
        return None

def process_profile_pic():
    """Downloads GitHub profile pic, resizes to square, and saves as WebP."""
    url = f"https://github.com/{USERNAME}.png"
    try:
        print(f"Updating profile picture for {USERNAME}...")
        headers = {}
        if GITHUB_TOKEN:
            headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
            
        response = requests.get(url, timeout=15, headers=headers)
        img = Image.open(BytesIO(response.content))
        img = img.convert("RGB")
        
        # Resize to a standard 400x400 square
        img = img.resize((400, 400), Image.Resampling.LANCZOS)
        
        save_path = PROFILE_PATH
        img.save(save_path, "WEBP", quality=90)
        
        return "./public/assets/profile.webp"
    except Exception as e:
        print(f"    X Error updating profile pic: {e}")
        return f"https://github.com/{USERNAME}.png"

def main():
    print(f"Scanning GitHub for: {PINNED_REPOS}...")
    if GITHUB_TOKEN:
        print("Secure identity token loaded.")
    else:
        print("Warning: Running without an identity token (susceptible to rate limits).")

    target_path = os.path.abspath(os.path.join(BASE_DIR, '..', 'projects.json'))
    existing_output = {}
    try:
        with open(target_path, encoding="utf-8") as existing_file:
            existing_output = json.load(existing_file)
    except (OSError, json.JSONDecodeError) as e:
        print(f"Warning: Could not read existing portfolio data: {e}")

    existing_updated_at = existing_output.get("updated_at") if isinstance(existing_output, dict) else None
    existing_data = dict(existing_output) if isinstance(existing_output, dict) else {}
    existing_data.pop("updated_at", None)
    assets_before = asset_digests()
    
    # 1. PROCESS PROFILE PIC FIRST
    pfp_path = process_profile_pic()
    
    api_url = f"https://api.github.com/users/{USERNAME}/repos?per_page=100"
    headers = get_auth_headers()
    try:
        response = requests.get(api_url, timeout=10, headers=headers)
        if response.status_code == 403:
            print("GitHub API error: rate limit or access denied (403).")
            sys.exit(1)
        if not response.ok:
            print(f"GitHub API error: HTTP {response.status_code}.")
            sys.exit(1)

        repos = response.json()
        if not isinstance(repos, list):
            print("Error: Could not fetch repos.")
            sys.exit(1)
    except RequestException as e:
        print(f"Connection Error: {e}")
        sys.exit(1)
    
    repos_by_name = {repo["name"]: repo for repo in repos}
    portfolio_data = []

    for name in PINNED_REPOS:
        repo = repos_by_name.get(name)
        if not repo:
            print(f"Warning: Pinned repository not found: {name}")
            continue

        print(f"Adding: {name}")
        raw_img_url = get_image_from_readme(name)
        local_img_paths = None
        if raw_img_url:
            local_img_paths = process_and_save_image(raw_img_url, name)

        portfolio_data.append({
            "name": name,
            "description": repo.get('description', ""),
            "url": repo['html_url'],
            "stars": repo['stargazers_count'],
            "language": repo['language'],
            "tags": repo.get('topics', []),
            "images": local_img_paths
        })

    language_counts = {}
    for repo in repos:
        language = repo.get("language")
        if language:
            language_counts[language] = language_counts.get(language, 0) + 1

    languages = [
        {"name": language, "count": language_counts[language]}
        for language in LANGUAGE_SUMMARY
        if language_counts.get(language)
    ]
    articles = fetch_medium_articles()
    if articles is None:
        articles = load_existing_articles()

    # 2. SAVE AS NEW STRUCTURE
    output = {
        "profile_img": pfp_path,
        "projects": portfolio_data,
        "languages": languages,
        "articles": articles,
        "updated_at": existing_updated_at
    }

    output_without_timestamp = dict(output)
    output_without_timestamp.pop("updated_at", None)
    assets_after = asset_digests()
    meaningful_change = output_without_timestamp != existing_data or assets_after != assets_before

    if meaningful_change:
        output["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        print("Detected portfolio content or asset changes.")
    elif not isinstance(existing_updated_at, str):
        output["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        print("Existing sync time is unavailable; setting it now.")
    else:
        print("No portfolio content or asset changes detected; preserving sync time.")

    # Safely write the portfolio JSON atomically to prevent corruption
    temp_dir = os.path.dirname(target_path)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', delete=False, dir=temp_dir, suffix='.tmp') as tmp_file:
        json.dump(output, tmp_file, indent=4)
        tmp_file.flush()
        os.fsync(tmp_file.fileno())
    os.replace(tmp_file.name, target_path)
    
    print(f"\nSuccess! Found {len(portfolio_data)} projects and updated PFP.")

if __name__ == "__main__":
    main()
