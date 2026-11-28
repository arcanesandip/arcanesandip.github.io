const initializedModals = new WeakSet();

export function initContactModal() {
    const contactBtn = document.getElementById('nav-contact-btn');
    const modal = document.getElementById('contact-modal');
    const modalContent = modal?.querySelector('.modal-content');

    if (
        !contactBtn ||
        !modal ||
        !modalContent ||
        !modalContent.querySelector('#contact-form') ||
        initializedModals.has(modal)
    ) {
        return;
    }

    initializedModals.add(modal);

    const originalModalHTML = modalContent.innerHTML;
    let scrollPosition = 0;
    let closeTimer = null;
    let restoreTimer = null;
    let submissionGeneration = 0;

    function getFocusableElements() {
        return Array.from(modal.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(element => element.getClientRects().length > 0);
    }

    function closeModal() {
        if (modal.hasAttribute('inert')) return;

        submissionGeneration += 1;
        modal.classList.remove('is-active');
        modal.setAttribute('inert', '');
        document.body.classList.remove('no-scroll');
        window.scrollTo(0, scrollPosition);
        document.removeEventListener('keydown', handleKeydown, true);

        if (closeTimer !== null) {
            window.clearTimeout(closeTimer);
            closeTimer = null;
        }

        restoreTimer = window.setTimeout(() => {
            if (modal.hasAttribute('inert')) {
                modalContent.innerHTML = originalModalHTML;
            }
            restoreTimer = null;
        }, 250);

        contactBtn.focus();
    }

    function handleKeydown(event) {
        if (modal.hasAttribute('inert')) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            closeModal();
            return;
        }

        if (event.key !== 'Tab') return;

        const focusable = getFocusableElements();
        if (!focusable.length) {
            event.preventDefault();
            modalContent.focus();
            return;
        }

        const activeIndex = focusable.indexOf(document.activeElement);
        if (event.shiftKey && activeIndex <= 0) {
            event.preventDefault();
            focusable[focusable.length - 1].focus();
        } else if (!event.shiftKey && (activeIndex === -1 || activeIndex === focusable.length - 1)) {
            event.preventDefault();
            focusable[0].focus();
        }
    }

    function showFeedback(title, message, isSuccess) {
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.id = 'close-modal-btn';
        closeButton.className = 'close-btn';
        closeButton.setAttribute('aria-label', 'Close modal');
        closeButton.textContent = '×';

        const feedback = document.createElement('div');
        feedback.className = 'contact-feedback';
        feedback.setAttribute('role', 'status');
        feedback.setAttribute('aria-live', 'polite');
        feedback.tabIndex = -1;

        const icon = document.createElement('span');
        icon.className = `contact-feedback-icon${isSuccess ? '' : ' is-error'}`;
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = isSuccess ? '✓' : '✕';

        const heading = document.createElement('h3');
        heading.id = 'contact-modal-title';
        heading.className = 'modal-title';
        heading.textContent = title;

        const description = document.createElement('p');
        description.className = 'modal-subtitle';
        description.textContent = message;

        feedback.append(icon, heading, description);
        modalContent.replaceChildren(closeButton, feedback);
        feedback.focus();
    }

    async function handleSubmit(event, form) {
        event.preventDefault();

        const requestGeneration = ++submissionGeneration;
        const submitButton = form.querySelector('.form-submit-btn');
        const formData = new FormData(form);
        const inputName = String(formData.get('name') || '');

        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = 'DISPATCHING...';
            submitButton.style.opacity = '0.5';
        }

        try {
            const response = await fetch(form.action, {
                method: 'POST',
                body: new URLSearchParams(formData),
                headers: { Accept: 'application/json' }
            });

            if (requestGeneration !== submissionGeneration) return;

            if (response.ok) {
                showFeedback(
                    'Message Dispatched',
                    `Thanks ${inputName}. The message was sent successfully.`,
                    true
                );
                closeTimer = window.setTimeout(closeModal, 3000);
            } else {
                showFeedback(
                    'Transmission Error',
                    'Formspree rejected the request. Please try again.',
                    false
                );
            }
        } catch (error) {
            if (requestGeneration !== submissionGeneration) return;

            console.warn('Contact form submission failed.', error);
            const isFileProtocol = window.location.protocol === 'file:';
            showFeedback(
                isFileProtocol ? 'Local Preview Restriction' : 'Network Error',
                isFileProtocol
                    ? 'Browsers restrict form submissions from file pages. Serve this site over HTTP or HTTPS to submit.'
                    : 'Could not reach Formspree. Check your connection and try again.',
                false
            );
        }
    }

    contactBtn.addEventListener('click', event => {
        event.preventDefault();
        if (!modal.hasAttribute('inert')) return;

        if (restoreTimer !== null) {
            window.clearTimeout(restoreTimer);
            restoreTimer = null;
            modalContent.innerHTML = originalModalHTML;
        }

        scrollPosition = window.scrollY;
        modal.removeAttribute('inert');
        modal.classList.add('is-active');
        document.body.classList.add('no-scroll');
        document.addEventListener('keydown', handleKeydown, true);
        requestAnimationFrame(() => modalContent.focus());
    });

    modalContent.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('#close-modal-btn')) {
            closeModal();
        }
    });

    modal.addEventListener('click', event => {
        if (event.target === modal) closeModal();
    });

    modalContent.addEventListener('submit', event => {
        const form = event.target;
        if (form instanceof HTMLFormElement && form.id === 'contact-form') {
            handleSubmit(event, form);
        }
    });
}
