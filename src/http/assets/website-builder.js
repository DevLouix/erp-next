(() => {
  const message = (text, isError = false) => {
    const target = document.querySelector('[data-website-message]');
    if (!target) return;
    target.textContent = text;
    target.classList.toggle('error', isError);
    target.hidden = !text;
  };

  const request = async (url, method, payload) => {
    message('Saving your changes…');
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || 'The request could not be completed.');
    window.location.reload();
  };

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    try {
      if (form.matches('[data-website-settings]')) {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        await request(form.action, 'PATCH', {
          expectedVersion: Number(values.expectedVersion),
          settings: {
            title: values.title,
            tagline: values.tagline,
            accentColor: values.accentColor,
            logoUrl: values.logoUrl,
          },
        });
      } else if (form.matches('[data-website-page-form]')) {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        const blocks = [...form.querySelectorAll('[data-website-block]')].map((element) => {
          const value = (name) => element.querySelector(`[name="${name}"]`)?.value || '';
          const items = [...element.querySelectorAll('[data-website-item]')].map((item) => ({
            title: item.querySelector('[name="itemTitle"]')?.value || '',
            body: item.querySelector('[name="itemBody"]')?.value || '',
            meta: item.querySelector('[name="itemMeta"]')?.value || '',
          }));
          return {
            id: element.dataset.blockId,
            type: value('type'),
            eyebrow: value('eyebrow'),
            heading: value('heading'),
            body: value('body'),
            ctaLabel: value('ctaLabel'),
            ctaHref: value('ctaHref'),
            imageUrl: value('imageUrl'),
            imageAlt: value('imageAlt'),
            customHtml: value('customHtml'),
            customCss: value('customCss'),
            items,
          };
        });
        await request(form.action, 'PATCH', {
          expectedVersion: Number(values.expectedVersion),
          settings: {
            title: values.title,
            slug: values.slug,
            metaTitle: values.metaTitle,
            metaDescription: values.metaDescription,
          },
          blocks,
        });
      } else if (form.matches('[data-website-create-page]')) {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        await request(form.action, 'POST', {
          title: values.title,
          expectedVersion: Number(values.expectedVersion),
        });
      } else if (form.matches('[data-website-domain-form]')) {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        await request(form.action, 'POST', { domain: values.domain });
      }
    } catch (error) {
      message(error instanceof Error ? error.message : 'The request could not be completed.', true);
    }
  });

  document.addEventListener('click', async (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-website-action]')
      : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const action = button.dataset.websiteAction;
    try {
      if (action === 'add-block') {
        await request(button.dataset.url, 'POST', {
          type: button.dataset.type,
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'move-block') {
        await request(button.dataset.url, 'POST', {
          direction: button.dataset.direction,
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'remove-block') {
        await request(button.dataset.url, 'DELETE', {
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'switch-template') {
        if (!window.confirm(
          'This replaces all current pages. If your website is live, the new template will be published. Your brand settings and domains will stay. Continue?',
        )) return;
        await request(button.dataset.url, 'POST', {
          templateId: button.dataset.templateId,
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'publish' || action === 'unpublish') {
        await request(button.dataset.url, 'POST', {
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'delete-page') {
        if (!window.confirm('Delete this page and remove its published URL?')) return;
        await request(button.dataset.url, 'DELETE', {
          expectedVersion: Number(button.dataset.version),
        });
      } else if (action === 'verify-domain') {
        await request(button.dataset.url, 'POST', {});
      } else if (action === 'remove-domain' || action === 'retry-provision') {
        await request(button.dataset.url, 'POST', {});
      } else if (action === 'verify-alias') {
        await request(button.dataset.url, 'POST', {});
      } else if (action === 'remove-alias') {
        if (!window.confirm('Remove this redirect alias? Visitors will no longer reach your website through it.')) return;
        await request(button.dataset.url, 'DELETE', {});
      }
    } catch (error) {
      message(error instanceof Error ? error.message : 'The request could not be completed.', true);
    }
  });

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-website-item-add]') : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const items = button.closest('[data-website-block]')?.querySelector('[data-website-items]');
    const template = document.querySelector('#websiteItemTemplate');
    if (!items || !(template instanceof HTMLTemplateElement)) return;
    items.append(template.content.cloneNode(true));
  });

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-website-item-remove]') : null;
    if (!(button instanceof HTMLButtonElement)) return;
    button.closest('[data-website-item]')?.remove();
  });
})();
