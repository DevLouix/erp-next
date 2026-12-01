    (function () {
      document.querySelectorAll('[data-local-time]').forEach(function (element) {
        var date = new Date(element.dateTime);
        if (Number.isNaN(date.getTime())) return;
        element.textContent = new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short'
        }).format(date);
      });

      document.querySelectorAll('[data-table-filter]').forEach(function (input) {
        var table = document.getElementById(input.dataset.tableFilter);
        if (!table) return;
        input.addEventListener('input', function () {
          var query = input.value.trim().toLocaleLowerCase();
          table.querySelectorAll('tbody tr').forEach(function (row) {
            row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
          });
        });
      });
    })();

    (function () {
      var button = document.querySelector('[data-theme-toggle]');
      var root = document.documentElement;
      var initial = root.getAttribute('data-theme') || 'dark';
      if (!button) return;
      button.setAttribute('aria-label', 'Switch to ' + (initial === 'dark' ? 'light' : 'dark') + ' theme');
      button.setAttribute('title', 'Switch to ' + (initial === 'dark' ? 'light' : 'dark') + ' theme');
      button.setAttribute('aria-pressed', String(initial === 'light'));
      button.addEventListener('click', function () {
        var theme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', theme);
        try { localStorage.setItem('erpnext-hosting-theme', theme); } catch (_) {}
        button.setAttribute('aria-label', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme');
        button.setAttribute('title', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme');
        button.setAttribute('aria-pressed', String(theme === 'light'));
      });
      document.querySelectorAll('form').forEach(function (form) {
        form.addEventListener('submit', function () {
          if (form.dataset.submitting === 'true') return;
          form.dataset.submitting = 'true';
          form.querySelectorAll('button[type="submit"]').forEach(function (button) {
            button.disabled = true;
            button.dataset.originalLabel = button.textContent || '';
            button.textContent = 'Working...';
          });
        });
      });
      document.querySelectorAll('[data-copy-value]').forEach(function (button) {
        button.addEventListener('click', function () {
          var feedback = button.parentElement.querySelector('[data-copy-feedback]');
          if (!navigator.clipboard || !navigator.clipboard.writeText) {
            feedback.textContent = 'Clipboard access is unavailable. Select and copy the value.';
            return;
          }
          navigator.clipboard.writeText(button.dataset.copyValue).then(function () {
            button.textContent = 'Copied';
            feedback.textContent = '';
            window.setTimeout(function () { button.textContent = 'Copy'; }, 1800);
          }).catch(function () {
            feedback.textContent = 'Copy failed. Select and copy the value manually.';
          });
        });
      });
      var workspaceTabs = document.querySelector('[data-workspace-tabs]');
      if (workspaceTabs) {
        var tabs = Array.from(workspaceTabs.querySelectorAll('[role="tab"]'));
        var panels = Array.from(document.querySelectorAll('[data-workspace-tab-panel]'));
        function activateTab(tab, updateHistory) {
          tabs.forEach(function (item) {
            var selected = item === tab;
            item.setAttribute('aria-selected', String(selected));
            item.tabIndex = selected ? 0 : -1;
          });
          panels.forEach(function (panel) {
            panel.hidden = panel.dataset.workspaceTabPanel !== tab.dataset.tab;
          });
          if (updateHistory) {
            var url = new URL(window.location.href);
            url.searchParams.set('tab', tab.dataset.tab);
            window.history.pushState({}, '', url);
          }
        }
        var initiallySelectedTab = tabs.find(function (tab) {
          return tab.getAttribute('aria-selected') === 'true';
        });
        if (initiallySelectedTab) activateTab(initiallySelectedTab, false);
        workspaceTabs.addEventListener('click', function (event) {
          var tab = event.target.closest('[role="tab"]');
          if (!tab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          activateTab(tab, true);
        });
        workspaceTabs.addEventListener('keydown', function (event) {
          var index = tabs.indexOf(event.target);
          if (index < 0) return;
          var nextIndex = index;
          if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
          else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
          else if (event.key === 'Home') nextIndex = 0;
          else if (event.key === 'End') nextIndex = tabs.length - 1;
          else return;
          event.preventDefault();
          tabs[nextIndex].focus();
          activateTab(tabs[nextIndex], true);
        });
        window.addEventListener('popstate', function () {
          var selected = new URL(window.location.href).searchParams.get('tab');
          var tab = tabs.find(function (item) { return item.dataset.tab === selected; }) || tabs[0];
          if (tab) activateTab(tab, false);
        });
      }
      var confirmDialog = document.querySelector('[data-confirm-dialog]');
      if (confirmDialog) {
        var confirmForm = null;
        document.querySelectorAll('form[data-confirm]').forEach(function (form) {
          form.addEventListener('submit', function (event) {
            if (form.dataset.confirmed === 'true') {
              delete form.dataset.confirmed;
              return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            confirmForm = form;
            confirmDialog.querySelector('[data-confirm-message]').textContent = form.dataset.confirm;
            confirmDialog.querySelector('[data-confirm-submit]').textContent = form.dataset.confirmLabel || 'Confirm';
            confirmDialog.showModal();
          }, true);
        });
        confirmDialog.querySelector('[data-confirm-cancel]').addEventListener('click', function () {
          confirmForm = null;
          confirmDialog.close();
        });
        confirmDialog.querySelector('[data-confirm-submit]').addEventListener('click', function () {
          var pendingForm = confirmForm;
          confirmDialog.close();
          if (pendingForm) {
            confirmForm = null;
            pendingForm.dataset.confirmed = 'true';
            pendingForm.requestSubmit();
          }
        });
      }
    })();

    (function () {
      function secureRandomInt(max) {
        var range = Math.floor(4294967296 / max) * max;
        var value;
        do {
          var random = new Uint32Array(1);
          window.crypto.getRandomValues(random);
          value = random[0];
        } while (value >= range);
        return value % max;
      }

      function generatePassword() {
        if (!window.crypto || !window.crypto.getRandomValues) {
          throw new Error('Secure password generation is unavailable in this browser.');
        }
        var groups = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%*-_=+?'];
        var alphabet = groups.join('');
        var characters = groups.map(function (group) {
          return group[secureRandomInt(group.length)];
        });
        while (characters.length < 20) {
          characters.push(alphabet[secureRandomInt(alphabet.length)]);
        }
        for (var i = characters.length - 1; i > 0; i -= 1) {
          var index = secureRandomInt(i + 1);
          var character = characters[i];
          characters[i] = characters[index];
          characters[index] = character;
        }
        return characters.join('');
      }

      function updateForm(form) {
        var password = form.querySelector('[data-password-value]');
        var confirmation = form.querySelector('[data-password-confirm]');
        var match = form.querySelector('[data-password-match]');
        var meter = form.querySelector('[data-password-meter]');
        var strength = form.querySelector('[data-password-strength]');
        if (!password || !confirmation) return;

        var value = password.value;
        if (meter && strength) {
          var variety = [
            /[a-z]/.test(value),
            /[A-Z]/.test(value),
            /[0-9]/.test(value),
            /[^A-Za-z0-9]/.test(value)
          ].filter(Boolean).length;
          var score = (value.length >= 12 ? 1 : 0)
            + (value.length >= 16 ? 1 : 0)
            + (value.length >= 20 ? 1 : 0)
            + (variety >= 3 ? 1 : 0)
            + (variety === 4 ? 1 : 0);
          var level = score >= 4 ? 'strong' : score >= 2 ? 'fair' : 'weak';
          meter.value = score;
          meter.setAttribute('data-strength', value ? level : '');
          strength.textContent = !value
            ? 'Use at least 12 characters.'
            : value.length < 12
              ? 'Too short — use at least 12 characters.'
              : level.charAt(0).toUpperCase() + level.slice(1) + ' password';
        }

        confirmation.setCustomValidity('');
        if (!confirmation.value) {
          confirmation.removeAttribute('aria-invalid');
          if (match) {
            match.textContent = '';
            match.removeAttribute('data-match');
          }
          return;
        }
        var matches = value === confirmation.value;
        confirmation.setCustomValidity(matches ? '' : 'Administrator passwords do not match.');
        confirmation.setAttribute('aria-invalid', String(!matches));
        if (match) {
          match.textContent = matches ? 'Passwords match.' : 'Passwords do not match yet.';
          match.setAttribute('data-match', matches ? 'yes' : 'no');
        }
      }

      document.querySelectorAll('form[data-password-form]').forEach(function (form) {
        var password = form.querySelector('[data-password-value]');
        var confirmation = form.querySelector('[data-password-confirm]');
        if (!password || !confirmation) return;

        form.querySelectorAll('[data-password-toggle]').forEach(function (toggle) {
          toggle.addEventListener('click', function () {
            var input = document.getElementById(toggle.getAttribute('aria-controls'));
            if (!input) return;
            var visible = input.type === 'password';
            input.type = visible ? 'text' : 'password';
            toggle.textContent = visible ? 'Hide' : 'Show';
            toggle.setAttribute('aria-label', (visible ? 'Hide' : 'Show') + ' ' + (input === password ? 'password' : 'confirmation password'));
            toggle.setAttribute('aria-pressed', String(visible));
          });
        });

        password.addEventListener('input', function () { updateForm(form); });
        confirmation.addEventListener('input', function () { updateForm(form); });
        form.querySelectorAll('[data-password-generate]').forEach(function (button) {
          button.addEventListener('click', function () {
            try {
              var generated = generatePassword();
              password.value = generated;
              confirmation.value = generated;
              password.dispatchEvent(new Event('input', { bubbles: true }));
              confirmation.dispatchEvent(new Event('input', { bubbles: true }));
              password.type = 'text';
              confirmation.type = 'text';
              form.querySelectorAll('[data-password-toggle]').forEach(function (toggle) {
                toggle.textContent = 'Hide';
                toggle.setAttribute('aria-pressed', 'true');
                toggle.setAttribute('aria-label', 'Hide ' + (toggle.getAttribute('aria-controls') === password.id ? 'password' : 'confirmation password'));
              });
              password.focus();
            } catch (error) {
              var feedback = form.querySelector('[data-password-strength]');
              if (feedback) feedback.textContent = error.message;
            }
          });
        });
        form.addEventListener('submit', function (event) {
          updateForm(form);
          if (password.value.length < 12 || password.value.length > 128 || password.value !== confirmation.value) {
            event.preventDefault();
            if (password.value.length < 12 || password.value.length > 128) password.reportValidity();
            else confirmation.reportValidity();
          }
        });
      });
    })();
