import { initStarfield } from './stars.js';
import { applyZeroG } from './physics.js';
import { initContactModal } from './email.js';

initStarfield();
initContactModal();

const headerContainer = document.getElementById("portfolio-header-image-container");
if (headerContainer) {
    applyZeroG(headerContainer, { minDuration: 35, maxDuration: 55 });
}

const portfolioContainer = document.getElementById("repo-list");
const languageContainer = document.getElementById("language-list");
const articleContainer = document.getElementById("article-list");
const headerImage = document.querySelector(".portfolio-header-image");
const syncTime = document.getElementById("last-updated");
const CACHE_KEY = "arcanesandip_portfolio_cache";
const MAX_VISIBLE_TAGS = 4;

let memoryCache = null;

const monthYearFormatter = new Intl.DateTimeFormat("en", {
    month: "short",
    year: "numeric",
    timeZone: "UTC"
});

const syncDateFormatter = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC"
});

function escapeHTML(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeExternalUrl(value, allowedHosts) {
    if (typeof value !== "string") return null;

    try {
        const url = new URL(value);
        if (url.protocol !== "https:" || !allowedHosts.includes(url.hostname) || url.username || url.password) {
            return null;
        }
        return url.href;
    } catch {
        return null;
    }
}

function safeLocalAssetPath(value) {
    if (
        typeof value === "string" &&
        /^\.\/public\/assets\/[a-zA-Z0-9._/-]+$/.test(value) &&
        !value.split("/").includes("..")
    ) {
        return value;
    }
    return null;
}

function normalizePortfolioData(payload) {
    if (
        !isRecord(payload) ||
        !Array.isArray(payload.projects) ||
        !Array.isArray(payload.languages) ||
        !Array.isArray(payload.articles)
    ) {
        throw new Error("Portfolio data has an invalid shape.");
    }

    const projects = payload.projects.flatMap((project, index) => {
        if (!isRecord(project) || typeof project.name !== "string" || !project.name.trim()) {
            console.warn(`Skipping invalid project at index ${index}.`);
            return [];
        }

        const url = safeExternalUrl(project.url, ["github.com"]);
        if (!url) {
            console.warn(`Skipping project with an invalid GitHub URL: ${project.name}`);
            return [];
        }

        const images = isRecord(project.images)
            ? {
                desktop: safeLocalAssetPath(project.images.desktop),
                mobile: safeLocalAssetPath(project.images.mobile)
            }
            : null;

        return [{
            name: project.name.trim(),
            description: typeof project.description === "string" ? project.description : "",
            url,
            language: typeof project.language === "string" && project.language.trim()
                ? project.language.trim()
                : null,
            tags: Array.isArray(project.tags)
                ? project.tags.filter(tag => typeof tag === "string" && tag.trim()).map(tag => tag.trim())
                : [],
            images: images && images.desktop && images.mobile ? images : null
        }];
    });

    const languages = payload.languages.flatMap((language, index) => {
        const count = isRecord(language) ? Number(language.count) : NaN;
        if (!isRecord(language) || typeof language.name !== "string" || !language.name.trim() || !Number.isFinite(count) || count < 0) {
            console.warn(`Skipping invalid language entry at index ${index}.`);
            return [];
        }
        return [{ name: language.name.trim(), count }];
    });

    const articles = payload.articles.flatMap((article, index) => {
        if (
            !isRecord(article) ||
            typeof article.title !== "string" ||
            !article.title.trim() ||
            typeof article.published_at !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(article.published_at)
        ) {
            console.warn(`Skipping invalid Medium article at index ${index}.`);
            return [];
        }

        const date = new Date(`${article.published_at}T00:00:00Z`);
        if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== article.published_at) {
            console.warn(`Skipping Medium article with an invalid date: ${article.title}`);
            return [];
        }

        const url = safeExternalUrl(article.url, ["medium.com"]);
        if (!url) {
            console.warn(`Skipping Medium article with an invalid URL: ${article.title}`);
            return [];
        }

        return [{
            title: article.title.trim(),
            url,
            publishedAt: article.published_at,
            summary: typeof article.summary === "string" ? article.summary : ""
        }];
    });

    const profileImage = safeLocalAssetPath(payload.profile_img) ||
        safeExternalUrl(payload.profile_img, ["github.com", "avatars.githubusercontent.com"]);
    const parsedUpdatedAt = typeof payload.updated_at === "string" ? Date.parse(payload.updated_at) : NaN;
    const updatedAt = Number.isFinite(parsedUpdatedAt) ? new Date(parsedUpdatedAt).toISOString() : null;

    if (!updatedAt) {
        console.warn("Portfolio data has no valid update timestamp.");
    }

    return { profileImage, projects, languages, articles, updatedAt };
}

function renderLanguages(languages) {
    if (!languageContainer) return;

    languageContainer.innerHTML = languages.length
        ? languages.map(({ name, count }) => {
            const repositoryLabel = count === 1 ? "repository" : "repositories";
            return `<span class="language-badge" title="${escapeHTML(`${count} ${repositoryLabel}`)}">${escapeHTML(name)}</span>`;
        }).join("")
        : '<p class="loading-msg">No language data available.</p>';
}

function renderProjects(projects) {
    if (!portfolioContainer) return;

    if (!projects.length) {
        portfolioContainer.innerHTML = '<p class="loading-msg">No featured projects available.</p>';
        return;
    }

    portfolioContainer.innerHTML = projects.map(project => {
        const displayName = project.name.replace(/-/g, " ");
        const safeName = escapeHTML(displayName);
        const safeDescription = escapeHTML(project.description || "No description provided.");
        const safeUrl = escapeHTML(project.url);
        const initial = escapeHTML(displayName.charAt(0).toLowerCase());
        const preview = project.images
            ? `<picture>
                <source srcset="${escapeHTML(project.images.mobile)}" media="(max-width: 768px)">
                <img src="${escapeHTML(project.images.desktop)}" alt="${safeName} preview" class="project-img" loading="lazy">
            </picture>`
            : `<div class="no-img-placeholder" role="img" aria-label="${safeName} preview unavailable"><span class="placeholder-letter" aria-hidden="true">${initial}</span></div>`;

        const visibleTags = project.tags.slice(0, MAX_VISIBLE_TAGS);
        const tagsHtml = [
            ...visibleTags.map(tag => `<span class="tag-badge">${escapeHTML(tag)}</span>`),
            ...(project.tags.length > MAX_VISIBLE_TAGS
                ? [`<span class="tag-badge">+${project.tags.length - MAX_VISIBLE_TAGS}</span>`]
                : [])
        ].join("");

        const languageHtml = project.language
            ? `<span>${escapeHTML(project.language)}</span>`
            : "";

        return `<article class="repo-card">
            <div class="card-inner">
                ${preview}
                <div class="card-content">
                    <div class="card-header">
                        <h3>${safeName}</h3>
                    </div>
                    <div class="card-footer">
                        <a class="button my-work-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">
                            <span class="button-text">View repo</span>
                            <img src="./public/assets/icons/arrow-right.svg" alt="" class="right-arrow-icon" aria-hidden="true">
                        </a>
                        ${languageHtml}
                    </div>
                    <div class="tags-container">${tagsHtml}</div>
                    <p class="description">${safeDescription}</p>
                </div>
            </div>
        </article>`;
    }).join("");
}

function renderArticles(articles) {
    if (!articleContainer) return;

    if (!articles.length) {
        articleContainer.innerHTML = '<p class="loading-msg">No articles available.</p>';
        return;
    }

    articleContainer.innerHTML = articles.map(article => {
        const safeTitle = escapeHTML(article.title);
        const safeUrl = escapeHTML(article.url);
        const date = new Date(`${article.publishedAt}T00:00:00Z`);
        return `<article class="article-row">
            <time class="article-date" datetime="${escapeHTML(article.publishedAt)}">${escapeHTML(monthYearFormatter.format(date))}</time>
            <div class="article-content">
                <h3 class="article-title"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeTitle}</a></h3>
                <p class="article-summary">${escapeHTML(article.summary)}</p>
            </div>
            <a class="article-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer" aria-label="Read ${safeTitle}">
                <img src="./public/assets/icons/arrow-right.svg" alt="" aria-hidden="true">
            </a>
        </article>`;
    }).join("");
}

function updateSyncTime(updatedAt) {
    if (!syncTime) return;

    if (!updatedAt) {
        syncTime.removeAttribute("datetime");
        syncTime.textContent = "sync date unavailable";
        return;
    }

    const date = new Date(updatedAt);
    syncTime.dateTime = date.toISOString();
    syncTime.textContent = syncDateFormatter.format(date);
}

function renderPortfolio(data) {
    if (headerImage && data.profileImage) {
        headerImage.src = data.profileImage;
    }

    renderLanguages(data.languages);
    renderProjects(data.projects);
    renderArticles(data.articles);
    updateSyncTime(data.updatedAt);
}

function readCache() {
    if (memoryCache) return memoryCache;

    try {
        return localStorage.getItem(CACHE_KEY);
    } catch (error) {
        console.warn("Portfolio cache is unavailable; using memory fallback.", error);
        return memoryCache;
    }
}

function writeCache(serializedData) {
    memoryCache = serializedData;
    try {
        localStorage.setItem(CACHE_KEY, serializedData);
    } catch (error) {
        console.warn("Could not save portfolio data to local storage.", error);
    }
}

function renderOfflineErrors() {
    if (portfolioContainer) {
        portfolioContainer.innerHTML = '<p class="error-msg">Offline: Could not load projects.</p>';
    }
    if (languageContainer) {
        languageContainer.innerHTML = '<p class="error-msg">Offline: Could not load languages.</p>';
    }
    if (articleContainer) {
        articleContainer.innerHTML = '<p class="error-msg">Offline: Could not load articles.</p>';
    }
}

async function loadPortfolio() {
    let cachedRaw = readCache();
    let cachedData = null;

    if (cachedRaw) {
        try {
            cachedData = normalizePortfolioData(JSON.parse(cachedRaw));
            renderPortfolio(cachedData);
        } catch (error) {
            console.warn("Ignoring invalid cached portfolio data.", error);
            cachedRaw = null;
        }
    }

    try {
        const response = await fetch("./projects.json");
        if (!response.ok) {
            throw new Error(`Could not load projects.json (HTTP ${response.status}).`);
        }

        const freshPayload = await response.json();
        const freshData = normalizePortfolioData(freshPayload);
        const freshRaw = JSON.stringify(freshPayload);

        if (!cachedData || freshRaw !== cachedRaw) {
            writeCache(freshRaw);
            renderPortfolio(freshData);
            console.info("Portfolio updated from server.");
        }
    } catch (error) {
        console.error("Portfolio sync failed.", error);
        if (!cachedData) {
            renderOfflineErrors();
        }
    }
}

loadPortfolio();
