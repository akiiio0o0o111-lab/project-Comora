/* ============================================================
   КОМОРА — локальна логіка сайту
   ============================================================ */

(function () {
  'use strict';

  const { PRODUCTS, REGIONS, RECIPES } = window.KOMORA;

  /* ---------- Утиліти ---------- */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem('komora:' + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (error) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem('komora:' + key, JSON.stringify(value));
      } catch (error) {
        /* localStorage недоступний — працюємо без збереження */
      }
    }
  };

  const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));

  const numberFmt = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
  const moneyFmt = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });

  const fmtNum = (n) => numberFmt.format(n);
  const fmtMoney = (n) => moneyFmt.format(n) + ' ₴';

  function plural(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  const normalise = (value) =>
    String(value)
      .toLowerCase()
      .replace(/['`’ʼ]/g, '')
      .replace(/[^a-zа-яіїєґ0-9\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  function validationStem(word) {
    const value = String(word);
    if (value.length <= 3) return value;
    return value.replace(
      /(ами|ями|ого|ому|ах|ях|ою|ею|ів|ев|ам|ям|ом|ем|ою|ею|ий|ій|им|ім|ою|ею|а|я|у|ю|і|ї|е|є|о|и|ь)$/i,
      ''
    );
  }

  function productForms(product) {
    return [product.name].concat(product.aliases || []).map(normalise).filter(Boolean);
  }

  function classifyProduct(value) {
    const nq = normalise(value);
    if (!nq || nq.length < 2) return null;
    const qWords = nq.split(' ');
    const qStems = qWords.map(validationStem);
    const entries = Object.entries(PRODUCTS);

    // 1) Точний збіг по нормалізованій формі
    for (let i = 0; i < entries.length; i++) {
      const id = entries[i][0];
      const product = entries[i][1];
      if (productForms(product).indexOf(nq) !== -1) {
        return { id: id, product: product };
      }
    }

    // 2) Збіг по стемах слів (для відмінків)
    for (let i = 0; i < entries.length; i++) {
      const id = entries[i][0];
      const product = entries[i][1];
      const hit = productForms(product).some((form) => {
        const fWords = form.split(' ');
        if (fWords.length !== qWords.length) return false;
        return fWords.every((word, index) => {
          if (word === qWords[index]) return true;
          const fs = validationStem(word);
          return fs.length >= 3 && fs === qStems[index];
        });
      });
      if (hit) return { id: id, product: product };
    }

    return null;
  }

  function editDistance(a, b) {
    const m = a.length;
    const n = b.length;
    if (!m) return n;
    if (!n) return m;
    let row = Array.from({ length: n + 1 }, (_, index) => index);
    for (let i = 1; i <= m; i++) {
      const next = [i];
      for (let j = 1; j <= n; j++) {
        next[j] = Math.min(
          row[j] + 1,
          next[j - 1] + 1,
          row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
      row = next;
    }
    return row[n];
  }

  function suggestProduct(value) {
    const nq = normalise(value);
    if (nq.length < 3) return null;
    let best = null;
    Object.values(PRODUCTS).forEach((product) => {
      [product.name].concat(product.aliases || []).forEach((candidate) => {
        const nc = normalise(candidate);
        if (!nc || Math.abs(nc.length - nq.length) > 3) return;
        const distance = editDistance(nq, nc);
        const limit = Math.max(1, Math.ceil(Math.max(nq.length, nc.length) / 3));
        if (distance <= limit && (!best || distance < best.distance)) {
          best = { label: candidate, distance: distance };
        }
      });
    });
    return best ? best.label : null;
  }

  const PANTRY_STAPLE_IDS = new Set(['salt']);

  function isPantryStaple(id) {
    if (PANTRY_STAPLE_IDS.has(id)) return true;
    const product = PRODUCTS[id];
    if (!product) return false;
    const name = normalise(product.name);
    // Спеції на кшталт перцю (але не солодкий перець) — вважаємо "майже завжди є вдома"
    if (name.indexOf('перець') !== -1 || name.indexOf('перец') !== -1) {
      return name.indexOf('солод') === -1;
    }
    return false;
  }

  function searchRecipes(queries) {
    const list = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));
    const productIds = new Set();
    list.forEach((query) => {
      const found = classifyProduct(query);
      if (found) productIds.add(found.id);
    });
    return RECIPES.map((recipe) => {
      const matched = [];
      const missing = [];
      recipe.ingredients.forEach((ingredient) => {
        const product = PRODUCTS[ingredient.id];
        const hit = productIds.has(ingredient.id);
        if (hit) {
          matched.push(product.name);
        } else if (!isPantryStaple(ingredient.id)) {
          missing.push(product.name);
        }
        // pantry staples (сіль, перець) не показуємо як "треба докупити"
      });
      const totalRelevant = matched.length + missing.length;
      return {
        recipe,
        matched,
        missing,
        score: totalRelevant > 0 ? matched.length / totalRelevant : 1
      };
    })
      .filter((item) => item.matched.length > 0)
      .sort((a, b) => {
        const aReady = a.missing.length === 0 ? 0 : 1;
        const bReady = b.missing.length === 0 ? 0 : 1;
        return aReady - bReady ||
          a.missing.length - b.missing.length ||
          b.score - a.score ||
          b.matched.length - a.matched.length ||
          a.recipe.time - b.recipe.time;
      });
  }

  function scaledQty(ingredient, recipe, servings) {
    return ingredient.qty * (servings / recipe.baseServings);
  }

  function qtyLabel(ingredient, recipe, servings) {
    const product = PRODUCTS[ingredient.id];
    let qty = scaledQty(ingredient, recipe, servings);
    if (product.unit === 'шт') {
      qty = Math.round(qty * 2) / 2;
      return fmtNum(qty) + ' шт';
    }
    qty = qty < 50 ? Math.max(1, Math.round(qty)) : Math.round(qty / 5) * 5;
    if (qty >= 1000) {
      return fmtNum(Math.round((qty / 1000) * 10) / 10) + ' ' + (product.unit === 'г' ? 'кг' : 'л');
    }
    return fmtNum(qty) + ' ' + product.unit;
  }

  function unitPriceLabel(product) {
    if (product.unit === 'г') return product.price + ' ₴/кг';
    if (product.unit === 'мл') return product.price + ' ₴/л';
    return product.price + ' ₴/шт';
  }

  function regionById(id) {
    return REGIONS.find((region) => region.id === id) || null;
  }

  function currentRegion() {
    return regionById(store.get('region', null));
  }

  function lineCost(ingredient, recipe, servings, region) {
    const product = PRODUCTS[ingredient.id];
    const coefficient = region ? region.coef : 1;
    const qty = scaledQty(ingredient, recipe, servings);
    const cost = product.unit === 'шт' ? qty * product.price : (qty / 1000) * product.price;
    return Math.max(1, Math.round(cost * coefficient + 1e-9));
  }

  function ingredientsTotal(recipe, servings, region) {
    return recipe.ingredients.reduce(
      (sum, ingredient) => sum + lineCost(ingredient, recipe, servings, region),
      0
    );
  }

  function recipeById(id) {
    return RECIPES.find((recipe) => recipe.id === id) || null;
  }

  function savedRecipeIds() {
    const list = store.get('savedRecipes', []);
    return Array.isArray(list) ? list.filter((id) => recipeById(id)) : [];
  }

  function isRecipeSaved(id) {
    return savedRecipeIds().indexOf(id) !== -1;
  }

  function toggleSavedRecipe(id) {
    const list = savedRecipeIds();
    const index = list.indexOf(id);
    if (index === -1) list.push(id);
    else list.splice(index, 1);
    store.set('savedRecipes', list);
    return index === -1;
  }

  function toast(message) {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('is-visible'), 3200);
  }

  const ICONS = {
    arrow: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h13M12.5 6.5 18 12l-5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s6.5-5.4 6.5-10.2A6.5 6.5 0 0 0 5.5 10.8C5.5 15.6 12 21 12 21Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10.5" r="2.4" stroke="currentColor" stroke-width="1.7"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 18h6M10 21h4M8.5 14.5A5.5 5.5 0 1 1 15.5 14.5c-.8.6-1.2 1.3-1.3 2.5h-4.4c-.1-1.2-.5-1.9-1.3-2.5Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    pencil: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m13.5 5.5 3 3" stroke="currentColor" stroke-width="1.7"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12a7 7 0 1 1-2.05-4.95M19 5v4.5h-4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function initHelp() {
    const dialog = $('#helpDialog');
    const openBtn = $('[data-help]');
    const closeBtn = $('[data-close]');
    if (!dialog || !openBtn) return;

    openBtn.addEventListener('click', () => {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      });
    }

    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
    });
  }

  /* ---------- Головна ---------- */
  function initHome() {
    const continueCard = $('#continueCard');
    if (!continueCard) return;
    const last = store.get('lastRecipe', null);
    const products = store.get('products', []);
    if (last) {
      const recipe = recipeById(last);
      if (recipe) {
        continueCard.hidden = false;
        continueCard.innerHTML =
          '<a class="continue-link" href="recipe.html?id=' + encodeURIComponent(recipe.id) + '">' +
            '<span class="continue-icon ' + recipe.tone + '" aria-hidden="true">' + recipe.emoji + '</span>' +
            '<span class="continue-body">' +
              '<span class="continue-label">Продовжити</span>' +
              '<span class="continue-title">' + escapeHtml(recipe.title) + '</span>' +
            '</span>' +
            '<span class="continue-arrow" aria-hidden="true">' + ICONS.arrow + '</span>' +
          '</a>';
        return;
      }
    }
    if (Array.isArray(products) && products.length) {
      continueCard.hidden = false;
      continueCard.innerHTML =
        '<a class="continue-link" href="products.html">' +
          '<span class="continue-icon continue-icon-saved" aria-hidden="true">🥕</span>' +
          '<span class="continue-body">' +
            '<span class="continue-label">У вас збережені продукти</span>' +
            '<span class="continue-title">' + products.slice(0, 3).map(escapeHtml).join(', ') + (products.length > 3 ? '…' : '') + '</span>' +
          '</span>' +
          '<span class="continue-arrow" aria-hidden="true">' + ICONS.arrow + '</span>' +
        '</a>';
    }
  }

  /* ---------- Ввід продуктів ---------- */
  function initProducts() {
    const form = $('#productsForm');
    if (!form) return;
    const rowsWrap = $('#productRows');
    const addBtn = $('#addProduct');
    const editBtn = $('#editProducts');
    const errorBox = $('#formError');
    const MAX = 8;

    function allProductNames() {
      const names = [];
      Object.values(PRODUCTS).forEach((p) => {
        names.push(p.name);
      });
      return names;
    }
    const PRODUCT_NAMES = allProductNames();

    function getSuggestions(value) {
      const q = normalise(value);
      if (!q) return [];
      const starts = [];
      const contains = [];
      PRODUCT_NAMES.forEach((name) => {
        const n = normalise(name);
        if (!n) return;
        if (n.indexOf(q) === 0) starts.push(name);
        else if (n.indexOf(q) !== -1) contains.push(name);
      });
      return starts.concat(contains).slice(0, 6);
    }

    function closeAllSuggest(exceptRow) {
      $$('.product-row', rowsWrap).forEach((row) => {
        if (exceptRow && row === exceptRow) return;
        const box = $('.product-suggest', row);
        if (box) { box.hidden = true; box.innerHTML = ''; }
      });
    }

    function renderSuggest(row) {
      const input = $('.product-input', row);
      const box = $('.product-suggest', row);
      if (!input || !box) return;
      const items = getSuggestions(input.value.trim());
      if (!items.length) { box.hidden = true; box.innerHTML = ''; return; }
      box.hidden = false;
      box.innerHTML = items.map((name, i) =>
        '<button type="button" class="product-suggest-item" data-suggest-pick="' + escapeHtml(name) + '" role="option">' + escapeHtml(name) + '</button>'
      ).join('');
    }

    function setStatus(row, state) {
      // state: '', 'ok', 'bad'
      row.classList.toggle('is-recognized', state === 'ok');
      row.classList.toggle('has-error', state === 'bad');
      const status = $('.product-status', row);
      if (status) {
        if (state === 'ok') { status.textContent = '✓'; status.className = 'product-status is-ok'; status.title = 'Продукт розпізнано'; }
        else if (state === 'bad') { status.textContent = '!'; status.className = 'product-status is-bad'; status.title = 'Продукт не розпізнано'; }
        else { status.textContent = ''; status.className = 'product-status'; status.title = ''; }
      }
    }

    function clearRowError(row) {
      const input = $('.product-input', row);
      const error = $('.product-error', row);
      if (input) input.removeAttribute('aria-invalid');
      if (error) { error.hidden = true; error.textContent = ''; }
      setStatus(row, '');
      row.classList.remove('has-error');
      syncRemoveVisibility();
    }

    function showRowError(row, rawValue) {
      const input = $('.product-input', row);
      const error = $('.product-error', row);
      const suggestion = suggestProduct(rawValue);
      if (input) input.setAttribute('aria-invalid', 'true');
      if (error) {
        error.innerHTML = suggestion
          ? 'Не знайшли такий продукт. Можливо: <button type="button" class="error-suggest" data-fix="' + escapeHtml(suggestion) + '">' + escapeHtml(suggestion) + '</button>?'
          : 'Не знайшли такий продукт. Спробуйте іншу назву (наприклад: яйця, курка, картопля).';
        error.hidden = false;
      }
      setStatus(row, 'bad');
      syncRemoveVisibility();
    }

    function syncRemoveVisibility() {
      const rows = $$('.product-row', rowsWrap);
      rows.forEach((row) => {
        const remove = $('.product-remove', row);
        const input = $('.product-input', row);
        if (!remove) return;
        const hasValue = input && input.value.trim().length > 0;
        remove.hidden = !(hasValue || rows.length > 1);
      });
    }

    function makeRow(value) {
      const row = document.createElement('div');
      row.className = 'product-row';
      row.innerHTML =
        '<div class="product-field-wrap">' +
          '<label class="product-field">' +
            '<span class="visually-hidden">Продукт</span>' +
            '<input class="product-input" type="text" maxlength="40" placeholder="Наприклад: картопля" autocomplete="off" value="' + escapeHtml(value || '') + '">' +
          '</label>' +
          '<span class="product-status" aria-hidden="true"></span>' +
          '<button class="product-remove" type="button" aria-label="Прибрати продукт" hidden>' +
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
          '</button>' +
          '<div class="product-suggest" role="listbox" hidden></div>' +
        '</div>' +
        '<p class="product-error" hidden></p>';
      return row;
    }

    function addRow(value, focusIt) {
      const count = $$('.product-row', rowsWrap).length;
      if (count >= MAX) {
        toast('Можна додати до ' + MAX + ' продуктів.');
        return null;
      }
      const row = makeRow(value);
      rowsWrap.appendChild(row);
      syncRemoveVisibility();
      if (focusIt) {
        const input = $('.product-input', row);
        if (input) input.focus();
      }
      return row;
    }

    function ensureInitialRows() {
      const saved = store.get('products', []);
      const list = Array.isArray(saved) && saved.length ? saved.slice(0, MAX) : [''];
      rowsWrap.innerHTML = '';
      list.forEach((v) => addRow(v, false));
      if (!$('.product-row', rowsWrap)) addRow('', false);
      // validate prefilled values quietly
      $$('.product-row', rowsWrap).forEach((row) => {
        const input = $('.product-input', row);
        if (!input) return;
        const raw = input.value.trim();
        if (!raw) return;
        const found = classifyProduct(raw);
        if (found) { input.value = found.product.name; setStatus(row, 'ok'); }
      });
      syncRemoveVisibility();
    }

    function focusNextOrCreate(row) {
      const rows = $$('.product-row', rowsWrap);
      const idx = rows.indexOf(row);
      const next = rows[idx + 1];
      if (next) {
        const input = $('.product-input', next);
        if (input) { input.focus(); input.select(); }
        return;
      }
      const created = addRow('', true);
      if (!created) {
        const input = $('.product-input', row);
        if (input) input.blur();
      }
    }

    if (addBtn) {
      addBtn.addEventListener('click', () => {
        addRow('', true);
      });
    }

    // "edit" button now acts as clear-all for simplicity
    if (editBtn) {
      editBtn.setAttribute('aria-label', 'Очистити всі поля');
      editBtn.setAttribute('title', 'Очистити всі поля');
      editBtn.addEventListener('click', () => {
        rowsWrap.innerHTML = '';
        addRow('', true);
        errorBox.hidden = true;
        errorBox.textContent = '';
        store.set('products', []);
        toast('Поля очищено.');
      });
    }

    rowsWrap.addEventListener('click', (event) => {
      const remove = event.target.closest('.product-remove');
      if (remove) {
        const row = remove.closest('.product-row');
        if (!row) return;
        const rows = $$('.product-row', rowsWrap);
        if (rows.length <= 1) {
          const input = $('.product-input', row);
          if (input) { input.value = ''; clearRowError(row); input.focus(); }
          const box = $('.product-suggest', row);
          if (box) { box.hidden = true; box.innerHTML = ''; }
          return;
        }
        const idx = rows.indexOf(row);
        const focusRow = rows[idx + 1] || rows[idx - 1];
        row.remove();
        syncRemoveVisibility();
        if (focusRow) {
          const input = $('.product-input', focusRow);
          if (input) input.focus();
        }
        return;
      }

      const pick = event.target.closest('[data-suggest-pick]');
      if (pick) {
        const row = pick.closest('.product-row');
        const input = row ? $('.product-input', row) : null;
        const name = pick.getAttribute('data-suggest-pick') || '';
        if (input) {
          input.value = name;
          clearRowError(row);
          setStatus(row, 'ok');
          const box = $('.product-suggest', row);
          if (box) { box.hidden = true; box.innerHTML = ''; }
          syncRemoveVisibility();
          focusNextOrCreate(row);
        }
        return;
      }

      const fix = event.target.closest('[data-fix]');
      if (fix) {
        const row = fix.closest('.product-row');
        const input = row ? $('.product-input', row) : null;
        if (input) {
          input.value = fix.getAttribute('data-fix') || '';
          clearRowError(row);
          const found = classifyProduct(input.value);
          if (found) { input.value = found.product.name; setStatus(row, 'ok'); }
          syncRemoveVisibility();
          input.focus();
        }
      }
    });

    rowsWrap.addEventListener('input', (event) => {
      const input = event.target.closest('.product-input');
      if (!input) return;
      const row = input.closest('.product-row');
      if (!row) return;
      errorBox.hidden = true;
      const raw = input.value.trim();
      if (!raw) {
        clearRowError(row);
        const box = $('.product-suggest', row);
        if (box) { box.hidden = true; box.innerHTML = ''; }
        return;
      }
      // live status
      const found = classifyProduct(raw);
      if (found) {
        setStatus(row, 'ok');
        const err = $('.product-error', row);
        if (err) { err.hidden = true; err.textContent = ''; }
        input.removeAttribute('aria-invalid');
      } else {
        // don't show hard error while typing, just neutral/bad hint
        setStatus(row, '');
        const err = $('.product-error', row);
        if (err) { err.hidden = true; err.textContent = ''; }
        input.removeAttribute('aria-invalid');
        row.classList.remove('has-error');
      }
      renderSuggest(row);
      syncRemoveVisibility();
    });

    rowsWrap.addEventListener('focusin', (event) => {
      const input = event.target.closest('.product-input');
      if (!input) return;
      const row = input.closest('.product-row');
      if (row) renderSuggest(row);
    });

    rowsWrap.addEventListener('keydown', (event) => {
      const input = event.target.closest('.product-input');
      if (!input) return;
      const row = input.closest('.product-row');
      if (!row) return;
      const box = $('.product-suggest', row);
      const items = box ? Array.from(box.querySelectorAll('[data-suggest-pick]')) : [];

      if (event.key === 'Escape') {
        if (box) { box.hidden = true; box.innerHTML = ''; }
        return;
      }

      if (event.key === 'ArrowDown' && items.length) {
        event.preventDefault();
        items[0].focus();
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        const raw = input.value.trim();
        if (raw) {
          const found = classifyProduct(raw);
          if (found) {
            input.value = found.product.name;
            setStatus(row, 'ok');
            const err = $('.product-error', row);
            if (err) { err.hidden = true; err.textContent = ''; }
          } else {
            // try to accept top suggestion if very close? no, show error
            showRowError(row, raw);
            if (box) { box.hidden = true; box.innerHTML = ''; }
            syncRemoveVisibility();
            return;
          }
        } else {
          clearRowError(row);
        }
        if (box) { box.hidden = true; box.innerHTML = ''; }
        syncRemoveVisibility();
        focusNextOrCreate(row);
        return;
      }

      if (event.key === 'Backspace' && !input.value) {
        const rows = $$('.product-row', rowsWrap);
        const idx = rows.indexOf(row);
        if (idx > 0) {
          event.preventDefault();
          const prev = rows[idx - 1];
          const prevInput = $('.product-input', prev);
          if (rows.length > 1 && !input.value.trim()) {
            // if current is empty and not the only row, remove it
            row.remove();
            syncRemoveVisibility();
          }
          if (prevInput) { prevInput.focus(); }
        }
      }
    });

    rowsWrap.addEventListener('keydown', (event) => {
      const pick = event.target.closest('[data-suggest-pick]');
      if (!pick) return;
      const row = pick.closest('.product-row');
      const box = $('.product-suggest', row);
      const items = box ? Array.from(box.querySelectorAll('[data-suggest-pick]')) : [];
      const idx = items.indexOf(pick);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = items[idx + 1] || items[0];
        if (next) next.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = items[idx - 1];
        if (prev) prev.focus();
        else {
          const input = $('.product-input', row);
          if (input) input.focus();
        }
      } else if (event.key === 'Escape') {
        const input = $('.product-input', row);
        if (box) { box.hidden = true; box.innerHTML = ''; }
        if (input) input.focus();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        pick.click();
      }
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('.product-field-wrap')) closeAllSuggest(null);
    });

    $$('.chip[data-suggest]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const value = chip.getAttribute('data-suggest') || chip.textContent.trim();
        const inputs = $$('.product-input', rowsWrap);
        const emptyRow = $$('.product-row', rowsWrap).find((r) => {
          const i = $('.product-input', r);
          return i && !i.value.trim();
        });
        if (emptyRow) {
          const input = $('.product-input', emptyRow);
          input.value = value;
          clearRowError(emptyRow);
          setStatus(emptyRow, 'ok');
          syncRemoveVisibility();
          focusNextOrCreate(emptyRow);
          return;
        }
        const row = addRow(value, false);
        if (row) {
          setStatus(row, 'ok');
          syncRemoveVisibility();
          focusNextOrCreate(row);
        }
      });
    });

    function validateRow(row) {
      const input = $('.product-input', row);
      const raw = input.value.trim();
      if (!raw) {
        clearRowError(row);
        return { empty: true, value: null };
      }
      const found = classifyProduct(raw);
      if (!found) {
        showRowError(row, raw);
        return { empty: false, value: null, invalid: raw };
      }
      clearRowError(row);
      input.value = found.product.name;
      setStatus(row, 'ok');
      return { empty: false, value: found.product.name, id: found.id };
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      errorBox.hidden = true;
      errorBox.textContent = '';
      closeAllSuggest(null);

      const rows = $$('.product-row', rowsWrap);
      const values = [];
      const ids = new Set();
      let hasInvalid = false;
      let firstInvalid = null;

      rows.forEach((row) => {
        const result = validateRow(row);
        if (result.empty) return;
        if (!result.value) {
          hasInvalid = true;
          if (!firstInvalid) firstInvalid = $('.product-input', row);
          return;
        }
        if (!ids.has(result.id)) {
          ids.add(result.id);
          values.push(result.value);
        }
      });

      if (hasInvalid) {
        errorBox.textContent = 'Перевірте виділені продукти — ми не змогли їх розпізнати.';
        errorBox.hidden = false;
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      if (!values.length) {
        errorBox.textContent = 'Додайте хоча б один продукт — наприклад, яйця або картопля.';
        errorBox.hidden = false;
        const panel = $('.panel');
        if (panel) {
          panel.classList.remove('shake');
          void panel.offsetWidth;
          panel.classList.add('shake');
        }
        const first = $('.product-input', rowsWrap);
        if (first) first.focus();
        return;
      }

      store.set('products', values);
      window.location.href = 'recipes.html?ing=' + encodeURIComponent(values.join('|'));
    });

    ensureInitialRows();
  }

  /* ---------- Підбір рецептів за продуктами ---------- */

  const FILTERS = [
    { id: 'all', label: 'Усі пропозиції' },
    { id: 'quick', label: 'Швидко' },
    { id: 'veg', label: 'Вегетаріанські' },
    { id: 'dinner', label: 'На вечерю' },
    { id: 'hearty', label: 'Ситні' }
  ];

  function filterMatches(item, filter) {
    const recipe = item.recipe;
    if (filter === 'all') return true;
    if (filter === 'quick') return recipe.time <= 30;
    if (filter === 'veg') return (recipe.tags || []).indexOf('вегетаріанське') !== -1 || (recipe.tags || []).indexOf('вегетаріанські') !== -1 || recipe.category === 'Вегетаріанське';
    if (filter === 'dinner') return (recipe.tags || []).indexOf('вечеря') !== -1 || recipe.category === 'Вечеря' || recipe.time >= 20;
    if (filter === 'hearty') return (recipe.tags || []).indexOf('ситно') !== -1 || (recipe.tags || []).indexOf('обід') !== -1 || recipe.category === 'Гаряче';
    return true;
  }

  function initMatchedRecipes(query) {
    const featured = $('#featured');
    if (!featured) return;

    const filtersRow = $('#filters');
    if (filtersRow) filtersRow.hidden = false;
    document.title = 'Що можна приготувати? — Комора';

    const state = { filter: 'all', list: [], almost: [], index: 0, mode: 'ready' };
    const matchedKey = 'matchedState:' + query.join('|');
    const savedMatched = store.get(matchedKey, null);
    if (savedMatched && typeof savedMatched === 'object') {
      if (typeof savedMatched.filter === 'string') state.filter = savedMatched.filter;
      if (Number.isFinite(savedMatched.index)) state.index = Math.max(0, Math.round(savedMatched.index));
    }
    function persistMatched() {
      store.set(matchedKey, { filter: state.filter, index: state.index });
    }

    if (query.length) {
      store.set('products', query);
    }

    function baseList() {
      return query.length
        ? searchRecipes(query)
        : RECIPES.map((recipe) => ({ recipe, matched: [], missing: [], score: 0 }));
    }

    function splitByAvailability(list) {
      const ready = [];
      const almost = [];
      list.forEach((item) => {
        if (!query.length || item.missing.length === 0) {
          ready.push(item);
        } else if (item.missing.length <= 2) {
          almost.push(item);
        }
        // рецепти, де бракує > 2 продуктів, не показуємо в цьому режимі
      });
      return { ready: ready, almost: almost };
    }

    function applyFilter() {
      const filtered = baseList().filter((item) => filterMatches(item, state.filter));
      const split = splitByAvailability(filtered);
      state.almost = split.almost;
      if (split.ready.length) {
        state.list = split.ready;
        state.mode = 'ready';
      } else {
        state.list = split.almost;
        state.mode = 'almost';
      }
      if (state.index >= state.list.length) state.index = 0;
    }

    function renderHead() {
      const eyebrow = $('#pageEyebrow');
      const title = $('#pageTitle');
      const lead = $('#pageLead');
      const line = $('#searchLine');

      if (query.length) {
        const all = searchRecipes(query);
        const split = splitByAvailability(all);
        const readyCount = split.ready.length;
        const almostCount = split.almost.length;
        eyebrow.textContent = 'Крок 2 · Ваші продукти';
        title.textContent = 'Що можна приготувати?';
        if (readyCount > 0) {
          lead.textContent = 'Знайшли ' + readyCount + ' ' + plural(readyCount, 'рецепт', 'рецепти', 'рецептів') +
            (readyCount === 1 ? ', який можна приготувати з того, що вже є.' : ', які можна приготувати з того, що вже є.') +
            (almostCount ? ' Нижче показали ще ' + almostCount + ' ' + plural(almostCount, 'варіант', 'варіанти', 'варіантів') + ', де треба докупити зовсім трохи.' : '');
        } else if (almostCount > 0) {
          lead.textContent = 'Точних збігів без докупівлі немає, але є ' + almostCount + ' ' + plural(almostCount, 'рецепт', 'рецепти', 'рецептів') +
            ', де потрібно докупити лише 1–2 продукти.';
        } else {
          lead.textContent = 'Поки не знайшли рецептів, які можна зібрати з цих продуктів. Додайте ще кілька продуктів або відкрийте каталог рецептів.';
        }
        line.innerHTML =
          '<span>Шукаємо за:</span> <strong>' + query.map(escapeHtml).join(', ') + '</strong>' +
          '<a href="products.html">Змінити</a>';
        line.hidden = false;
      } else {
        eyebrow.textContent = 'Крок 2 · Оберіть страву';
        title.textContent = 'Усі пропозиції';
        lead.textContent = 'Оберіть страву, яку хочеться приготувати. Ми покажемо список продуктів із приблизною ціною для вашого регіону.';
        line.hidden = true;
      }
    }

    function renderFilters() {
      const row = $('#filters');
      row.innerHTML = FILTERS.map(
        (filter) =>
          '<button class="chip' + (state.filter === filter.id ? ' is-active' : '') +
          '" type="button" data-filter="' + filter.id + '" aria-pressed="' +
          (state.filter === filter.id) + '">' + filter.label + '</button>'
      ).join('');
    }

    function matchBox(item) {
      if (!query.length) return '';
      const missingHtml = item.missing.length
        ? '<div class="match-line"><span class="match-label">Докупити</span><span class="match-items">' +
          item.missing.map(escapeHtml).join(', ') + '</span></div>'
        : '<div class="match-ok">' + ICONS.check + ' Усе є — нічого докуповувати!</div>';
      return (
        '<div class="match-box">' +
        '<div class="match-line"><span class="match-label">Є у вас</span><span class="match-items">' +
        item.matched.map(escapeHtml).join(', ') + '</span></div>' +
        missingHtml +
        '</div>'
      );
    }

    function renderCard(animate) {
      const item = state.list[state.index];
      if (!item) return;
      const recipe = item.recipe;

      const badge = query.length
        ? '<span class="badge badge-match' + (item.missing.length === 0 ? ' is-full' : '') + '">' +
          (item.missing.length === 0
            ? 'Усе є!'
            : item.matched.length + ' з ' + (item.matched.length + item.missing.length) + ' продуктів') +
          '</span>'
        : '';

      const recipeHref =
        'recipe.html?id=' + encodeURIComponent(recipe.id) +
        (query.length
          ? '&from=products&ing=' + encodeURIComponent(query.join('|'))
          : '&from=catalog');

      const ctaLabel = query.length
        ? 'Дивитись рецепт ' + ICONS.arrow
        : 'Обери рецепт та інгредієнти ' + ICONS.arrow;

      const modeNote = (query.length && state.mode === 'almost')
        ? '<p class="note" style="margin: 0 0 12px; color: var(--warn-ink);">Потрібно докупити лише ' + item.missing.length + ' ' + plural(item.missing.length, 'продукт', 'продукти', 'продуктів') + '.</p>'
        : '';

      featured.innerHTML =
        '<article class="dish-card' + (animate ? ' is-swapping' : '') + '" id="dishCard">' +
        '<div class="dish-media ' + recipe.tone + '">' +
        '<span class="media-emoji" aria-hidden="true">' + recipe.emoji + '</span>' +
        badge +
        '<span class="badge badge-cat">' + escapeHtml(recipe.category) + '</span>' +
        '</div>' +
        '<div class="dish-body">' +
        '<h2>' + escapeHtml(recipe.title) + '</h2>' +
        '<p class="dish-short">' + escapeHtml(recipe.short) + '</p>' +
        '<ul class="meta-row">' +
        '<li>' + recipe.time + ' хв</li>' +
        '<li>' + recipe.baseServings + ' ' + plural(recipe.baseServings, 'порція', 'порції', 'порцій') + '</li>' +
        '<li>' + escapeHtml(recipe.difficulty) + '</li>' +
        '</ul>' +
        modeNote +
        matchBox(item) +
        '<div class="dish-actions">' +
        '<a class="btn btn-primary btn-block" href="' + recipeHref + '">' +
        ctaLabel + '</a>' +
        '<button class="btn btn-outline btn-block" type="button" data-next' +
        (state.list.length < 2 ? ' disabled' : '') + '>' + ICONS.refresh + ' Обрати інший рецепт</button>' +
        '</div>' +
        '<p class="counter">Рецепт ' + (state.index + 1) + ' з ' + state.list.length + '</p>' +
        '</div>' +
        '</article>';

      renderThumbs();
    }

    function renderThumbs() {
      const wrap = $('#thumbsWrap');
      if (!wrap) return;
      if (state.list.length < 2) {
        wrap.hidden = true;
        return;
      }
      wrap.hidden = false;
      $('#thumbs').innerHTML = state.list
        .map(
          (item, index) =>
            '<button class="thumb' + (index === state.index ? ' is-active' : '') +
            '" type="button" data-index="' + index + '" aria-pressed="' + (index === state.index) + '">' +
            '<span class="thumb-art ' + item.recipe.tone + '">' + item.recipe.emoji + '</span>' +
            '<span class="thumb-name">' + escapeHtml(item.recipe.shortName) + '</span>' +
            '</button>'
        )
        .join('');
    }

    function renderEmpty() {
      const noSearch = query.length && baseList().length === 0;
      const emptyFilter = !noSearch && state.list.length === 0;

      featured.innerHTML =
        '<div class="empty-card">' +
        '<div class="empty-emoji" aria-hidden="true">' + (noSearch ? '🤔' : '🔍') + '</div>' +
        '<h2>' + (noSearch ? 'Поки що нічого не підібрали' : 'За цим фільтром нічого не знайшли') + '</h2>' +
        '<p>' +
        (noSearch
          ? 'Спробуйте інші продукти або перегляньте всі рецепти — можливо, вам підійде щось інше.'
          : 'Спробуйте інший фільтр — у нас є страви на будь-який настрій.') +
        '</p>' +
        '<div class="empty-actions">' +
        (noSearch
          ? '<a class="btn btn-primary btn-block" href="products.html">Змінити продукти</a>' +
            '<a class="btn btn-outline btn-block" href="recipes.html">Усі рецепти</a>'
          : '<button class="btn btn-primary btn-block" type="button" data-reset-filter>Показати всі</button>') +
        '</div></div>';
      const thumbsWrap = $('#thumbsWrap');
      if (thumbsWrap) thumbsWrap.hidden = true;
    }

    function renderAlmost() {
      let wrap = $('#almostReady');
      if (!wrap) {
        wrap = document.createElement('section');
        wrap.id = 'almostReady';
        wrap.className = 'almost-ready';
        const thumbsWrap = $('#thumbsWrap');
        if (thumbsWrap && thumbsWrap.parentNode) {
          thumbsWrap.parentNode.insertBefore(wrap, thumbsWrap.nextSibling);
        } else {
          featured.parentNode.insertBefore(wrap, featured.nextSibling);
        }
      }

      const show = query.length && state.mode === 'ready' && state.almost.length > 0;
      if (!show) {
        wrap.hidden = true;
        wrap.innerHTML = '';
        return;
      }

      wrap.hidden = false;
      wrap.innerHTML =
        '<div class="almost-head">' +
          '<p class="eyebrow">Майже готово</p>' +
          '<h2 class="section-title" style="margin:0 0 6px;">Треба докупити зовсім трохи</h2>' +
          '<p class="note" style="margin:0;">Ці варіанти відрізняються лише 1–2 продуктами. Сіль і перець не враховуємо — вони майже завжди є вдома.</p>' +
        '</div>' +
        '<div class="almost-grid">' +
        state.almost.map((item) => {
          const recipe = item.recipe;
          const recipeHref = 'recipe.html?id=' + encodeURIComponent(recipe.id) +
            '&from=products&ing=' + encodeURIComponent(query.join('|'));
          return (
            '<a class="almost-card" href="' + recipeHref + '">' +
              '<span class="almost-art ' + recipe.tone + '" aria-hidden="true">' + recipe.emoji + '</span>' +
              '<span class="almost-body">' +
                '<span class="almost-title">' + escapeHtml(recipe.title) + '</span>' +
                '<span class="almost-meta">' + recipe.time + ' хв · ' + escapeHtml(recipe.difficulty) + '</span>' +
                '<span class="almost-missing"><strong>Докупити:</strong> ' + item.missing.map(escapeHtml).join(', ') + '</span>' +
              '</span>' +
              '<span class="almost-arrow" aria-hidden="true">' + ICONS.arrow + '</span>' +
            '</a>'
          );
        }).join('') +
        '</div>';
    }

    function render(animate) {
      applyFilter();
      renderFilters();
      if (state.list.length) renderCard(animate);
      else renderEmpty();
      renderAlmost();
    }

    $('#filters').addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter]');
      if (!button) return;
      state.filter = button.getAttribute('data-filter');
      state.index = 0;
      persistMatched();
      render();
    });

    featured.addEventListener('click', (event) => {
      const next = event.target.closest('[data-next]');
      if (next) {
        state.index = (state.index + 1) % state.list.length;
        persistMatched();
        renderCard(true);
        return;
      }
      if (event.target.closest('[data-reset-filter]')) {
        state.filter = 'all';
        state.index = 0;
        render();
      }
    });

    const thumbs = $('#thumbs');
    if (thumbs) {
      thumbs.addEventListener('click', (event) => {
        const thumb = event.target.closest('[data-index]');
        if (!thumb) return;
        state.index = Number(thumb.getAttribute('data-index'));
        persistMatched();
        renderCard(true);
      });
    }

    renderHead();
    render();

    const savedScroll = store.get('matchedScroll:' + query.join('|'), 0);
    if (typeof savedScroll === 'number' && savedScroll > 0) {
      window.scrollTo(0, savedScroll);
    }
    window.addEventListener('beforeunload', () => {
      store.set('matchedScroll:' + query.join('|'), window.scrollY || window.pageYOffset || 0);
    });
  }

  /* ---------- Каталог рецептів ---------- */

  function recipeSearchText(recipe) {
    const parts = [recipe.title, recipe.short, recipe.category, (recipe.tags || []).join(' ')];
    (recipe.ingredients || []).forEach((ing) => {
      const p = PRODUCTS[ing.id];
      if (p) parts.push(p.name, (p.aliases || []).join(' '));
    });
    return normalise(parts.join(' '));
  }

  function initCatalogRecipes() {
    const grid = $('#catalogGrid');
    const tools = $('#catalogTools');
    const featured = $('#featured');
    const thumbsWrap = $('#thumbsWrap');
    if (!grid) return;

    if (featured) featured.hidden = true;
    if (thumbsWrap) thumbsWrap.hidden = true;
    if (tools) tools.hidden = false;
    grid.hidden = false;

    const searchInput = $('#catalogSearch');
    const searchClear = $('#catalogSearchClear');
    const toggle = $('#catalogFilterToggle');
    const panel = $('#catalogFilterPanel');
    const catWrap = $('#catalogCategories');
    const diffWrap = $('#catalogDifficulties');
    const timeWrap = $('#catalogTimes');
    const priceWrap = $('#catalogPrices');
    const savedWrap = $('#catalogSaved');
    const sortSel = $('#catalogSort');
    const resetBtn = $('#catalogReset');
    const countEl = $('#catalogResultCount');
    const activeEl = $('#catalogActive');
    const badgeEl = $('#catalogFilterBadge');

    const defaults = {
      search: '',
      category: 'all',
      difficulty: 'all',
      time: 'any',
      price: 'any',
      saved: 'all',
      sort: 'default',
      panelOpen: false
    };
    const savedState = store.get('catalogState', {});
    const state = Object.assign({}, defaults, (savedState && typeof savedState === 'object') ? savedState : {});

    const params = new URLSearchParams(window.location.search);
    if (params.get('saved') === '1') state.saved = 'saved';

    function persistState() {
      store.set('catalogState', {
        search: state.search,
        category: state.category,
        difficulty: state.difficulty,
        time: state.time,
        price: state.price,
        saved: state.saved,
        sort: state.sort,
        panelOpen: !!state.panelOpen
      });
    }

    function makeChip(group, value, label, active) {
      return '<button class="chip' + (active ? ' is-active' : '') + '" type="button" data-group="' + group + '" data-value="' + escapeHtml(value) + '" aria-pressed="' + active + '">' + escapeHtml(label) + '</button>';
    }

    function renderChips() {
      const categories = Array.from(new Set(RECIPES.map((r) => r.category)));
      if (catWrap) {
        catWrap.innerHTML = makeChip('category', 'all', 'Усі', state.category === 'all') +
          categories.map((c) => makeChip('category', c, c, state.category === c)).join('');
      }
      if (savedWrap) {
        savedWrap.innerHTML = makeChip('saved', 'all', 'Усі рецепти', state.saved === 'all') +
          makeChip('saved', 'saved', 'Збережені', state.saved === 'saved');
      }
      const difficulties = Array.from(new Set(RECIPES.map((r) => r.difficulty)));
      if (diffWrap) {
        diffWrap.innerHTML = makeChip('difficulty', 'all', 'Будь-яка', state.difficulty === 'all') +
          difficulties.map((d) => makeChip('difficulty', d, d, state.difficulty === d)).join('');
      }
      if (timeWrap) {
        timeWrap.innerHTML = [
          ['any', 'Будь-який'], ['fast', 'До 30 хв'], ['mid', '31–60 хв'], ['long', 'Понад 60 хв']
        ].map((o) => makeChip('time', o[0], o[1], state.time === o[0])).join('');
      }
      if (priceWrap) {
        priceWrap.innerHTML = [
          ['any', 'Будь-яка'], ['low', 'До 100 ₴'], ['mid', '100–200 ₴'], ['high', 'Понад 200 ₴']
        ].map((o) => makeChip('price', o[0], o[1], state.price === o[0])).join('');
      }
    }

    function matchesTime(recipe) {
      if (state.time === 'fast') return recipe.time <= 30;
      if (state.time === 'mid') return recipe.time > 30 && recipe.time <= 60;
      if (state.time === 'long') return recipe.time > 60;
      return true;
    }

    function matchesPrice(cost) {
      if (state.price === 'low') return cost <= 100;
      if (state.price === 'mid') return cost > 100 && cost <= 200;
      if (state.price === 'high') return cost > 200;
      return true;
    }

    function activeFilterCount() {
      let n = 0;
      if (state.category !== 'all') n++;
      if (state.difficulty !== 'all') n++;
      if (state.time !== 'any') n++;
      if (state.price !== 'any') n++;
      if (state.saved !== 'all') n++;
      if (state.search) n++;
      return n;
    }

    function getItems() {
      const q = normalise(state.search);
      const region = currentRegion() || REGIONS[0];
      return RECIPES.map((recipe) => {
        const cost = ingredientsTotal(recipe, recipe.baseServings, region);
        return { recipe: recipe, cost: cost, searchText: recipeSearchText(recipe) };
      }).filter((item) => {
        if (state.category !== 'all' && item.recipe.category !== state.category) return false;
        if (state.difficulty !== 'all' && item.recipe.difficulty !== state.difficulty) return false;
        if (!matchesTime(item.recipe)) return false;
        if (!matchesPrice(item.cost)) return false;
        if (state.saved === 'saved' && !isRecipeSaved(item.recipe.id)) return false;
        if (q) {
          const words = q.split(' ').filter(Boolean);
          if (!words.every((w) => item.searchText.indexOf(w) !== -1)) return false;
        }
        return true;
      }).sort((a, b) => {
        if (state.sort === 'price-asc') return a.cost - b.cost;
        if (state.sort === 'price-desc') return b.cost - a.cost;
        if (state.sort === 'time-asc') return a.recipe.time - b.recipe.time;
        if (state.sort === 'difficulty-asc') {
          const rank = { 'Легко': 0, 'Середньо': 1, 'Складно': 2 };
          const ra = rank[a.recipe.difficulty];
          const rb = rank[b.recipe.difficulty];
          return (ra === undefined ? 9 : ra) - (rb === undefined ? 9 : rb);
        }
        if (state.sort === 'title') return a.recipe.title.localeCompare(b.recipe.title, 'uk');
        return 0;
      });
    }

    function render() {
      const items = getItems();
      const n = activeFilterCount();
      if (badgeEl) { badgeEl.hidden = n === 0; badgeEl.textContent = String(n); }
      if (resetBtn) resetBtn.hidden = n === 0;
      if (searchClear) searchClear.hidden = !state.search;
      if (countEl) {
        countEl.textContent = items.length
          ? 'Показано ' + items.length + ' ' + plural(items.length, 'рецепт', 'рецепти', 'рецептів')
          : 'Нічого не знайдено';
      }
      if (activeEl) {
        const chips = [];
        if (state.search) chips.push('Пошук: «' + state.search + '»');
        if (state.category !== 'all') chips.push(state.category);
        if (state.difficulty !== 'all') chips.push(state.difficulty);
        if (state.time !== 'any') chips.push({fast:'До 30 хв',mid:'31–60 хв',long:'Понад 60 хв'}[state.time]);
        if (state.price !== 'any') chips.push({low:'До 100 ₴',mid:'100–200 ₴',high:'Понад 200 ₴'}[state.price]);
        if (state.saved !== 'all') chips.push('Збережені');
        activeEl.hidden = chips.length === 0;
        activeEl.innerHTML = chips.map((c) => '<span class="active-chip">' + escapeHtml(c) + '</span>').join('');
      }

      if (!items.length) {
        grid.innerHTML = '<div class="empty-card" style="grid-column:1/-1"><div class="empty-emoji" aria-hidden="true">🔎</div><h2>Нічого не знайдено</h2><p>Спробуйте змінити пошук або скинути фільтри.</p><div class="empty-actions"><button class="btn btn-primary btn-block" type="button" id="catalogEmptyReset">Скинути фільтри</button></div></div>';
        const btn = $('#catalogEmptyReset');
        if (btn) btn.addEventListener('click', reset);
        return;
      }

      grid.innerHTML = items.map((item) => {
        const recipe = item.recipe;
        const href = 'recipe.html?id=' + encodeURIComponent(recipe.id) + '&from=catalog';
        const saved = isRecipeSaved(recipe.id);
        return (
          '<article class="catalog-card">' +
            '<a class="catalog-card-media ' + recipe.tone + '" href="' + href + '" aria-label="' + escapeHtml(recipe.title) + '">' +
              '<span class="catalog-card-emoji" aria-hidden="true">' + recipe.emoji + '</span>' +
              '<span class="badge badge-cat">' + escapeHtml(recipe.category) + '</span>' +
            '</a>' +
            '<div class="catalog-card-body">' +
              '<div class="catalog-card-top">' +
                '<h2 class="catalog-card-title"><a href="' + href + '">' + escapeHtml(recipe.title) + '</a></h2>' +
                '<button class="save-btn' + (saved ? ' is-saved' : '') + '" type="button" data-save="' + escapeHtml(recipe.id) + '" aria-pressed="' + saved + '" aria-label="' + (saved ? 'Прибрати зі збережених' : 'Зберегти рецепт') + '">' +
                  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s-7-4.4-9.3-9A5.5 5.5 0 0 1 12 6.6 5.5 5.5 0 0 1 21.3 12c-2.3 4.6-9.3 9-9.3 9Z" stroke="currentColor" stroke-width="1.7"/></svg>' +
                '</button>' +
              '</div>' +
              '<p class="catalog-card-desc">' + escapeHtml(recipe.short) + '</p>' +
              '<ul class="meta-row">' +
                '<li>' + recipe.time + ' хв</li>' +
                '<li>' + recipe.baseServings + ' ' + plural(recipe.baseServings, 'порція', 'порції', 'порцій') + '</li>' +
                '<li>' + escapeHtml(recipe.difficulty) + '</li>' +
              '</ul>' +
              '<p class="catalog-card-price">≈ ' + fmtMoney(item.cost) + ' за ' + recipe.baseServings + ' ' + plural(recipe.baseServings, 'порцію', 'порції', 'порцій') + '</p>' +
            '</div>' +
          '</article>'
        );
      }).join('');
    }

    function reset() {
      state.search = '';
      state.category = 'all';
      state.difficulty = 'all';
      state.time = 'any';
      state.price = 'any';
      state.saved = 'all';
      state.sort = 'default';
      if (searchInput) searchInput.value = '';
      if (sortSel) sortSel.value = 'default';
      persistState();
      renderChips();
      render();
    }

    if (toggle && panel) {
      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!open));
        panel.hidden = open;
        state.panelOpen = !open;
        persistState();
      });
    }

    if (searchInput) {
      searchInput.value = state.search || '';
      searchInput.addEventListener('input', () => {
        state.search = searchInput.value.trim();
        persistState();
        render();
      });
    }
    if (searchClear) {
      searchClear.addEventListener('click', () => {
        state.search = '';
        if (searchInput) { searchInput.value = ''; searchInput.focus(); }
        persistState();
        render();
      });
    }
    if (sortSel) {
      sortSel.value = state.sort || 'default';
      sortSel.addEventListener('change', () => { state.sort = sortSel.value; persistState(); render(); });
    }
    if (resetBtn) resetBtn.addEventListener('click', reset);

    document.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-group][data-value]');
      if (chip && (catWrap && catWrap.contains(chip) || diffWrap && diffWrap.contains(chip) || timeWrap && timeWrap.contains(chip) || priceWrap && priceWrap.contains(chip) || savedWrap && savedWrap.contains(chip))) {
        const group = chip.getAttribute('data-group');
        const value = chip.getAttribute('data-value');
        state[group] = value;
        persistState();
        renderChips();
        render();
        return;
      }
      const saveBtn = event.target.closest('[data-save]');
      if (saveBtn) {
        const id = saveBtn.getAttribute('data-save');
        const nowSaved = toggleSavedRecipe(id);
        saveBtn.classList.toggle('is-saved', nowSaved);
        saveBtn.setAttribute('aria-pressed', String(nowSaved));
        saveBtn.setAttribute('aria-label', nowSaved ? 'Прибрати зі збережених' : 'Зберегти рецепт');
        toast(nowSaved ? 'Рецепт збережено.' : 'Рецепт прибрано зі збережених.');
        if (state.saved === 'saved') render();
      }
    });

    // restore panel state
    if (toggle && panel) {
      toggle.setAttribute('aria-expanded', String(!!state.panelOpen));
      panel.hidden = !state.panelOpen;
    }

    renderChips();
    render();

    // restore scroll position
    const savedScroll = store.get('catalogScroll', 0);
    if (typeof savedScroll === 'number' && savedScroll > 0) {
      window.scrollTo(0, savedScroll);
    }
    window.addEventListener('beforeunload', () => {
      store.set('catalogScroll', window.scrollY || window.pageYOffset || 0);
    });
  }

  function initRecipes() {
    const params = new URLSearchParams(window.location.search);
    const ing = (params.get('ing') || '').trim();
    const query = ing ? ing.split('|').map((s) => s.trim()).filter(Boolean) : [];
    const featured = $('#featured');
    const catalogGrid = $('#catalogGrid');
    const catalogTools = $('#catalogTools');

    if (query.length) {
      if (catalogGrid) catalogGrid.hidden = true;
      if (catalogTools) catalogTools.hidden = true;
      if (featured) featured.hidden = false;
      initMatchedRecipes(query);
    } else {
      if (featured) featured.hidden = true;
      initCatalogRecipes();
    }
  }




  /* ---------- Сторінка рецепта ---------- */
  function initRecipe() {
    const titleEl = $('#recipeTitle');
    if (!titleEl) return;

    const params = new URLSearchParams(window.location.search);
    const recipe = recipeById(params.get('id')) || RECIPES[0];
    if (!recipe) return;

    document.title = recipe.title + ' — Комора';
    store.set('lastRecipe', recipe.id);

    const categoryEl = $('#recipeCategory');
    const shortEl = $('#recipeShort');
    const metaEl = $('#recipeMeta');
    const heroEl = $('#recipeHero');
    const ingGrid = $('#ingGrid');
    const servingsText = $('#servingsText');
    const servingsValue = $('#servingsValue');
    const editServings = $('#editServings');
    const servingsEdit = $('#servingsEdit');
    const doneServings = $('#doneServings');
    const regionSelect = $('#regionSelect');
    const regionError = $('#regionError');
    const previewTotal = $('#previewTotal');
    const costPreview = $('#costPreview');
    const createBtn = $('#createBtn');
    const saveBtn = $('#saveRecipeBtn');
    const chooseBtn = $('#chooseBtn');
    const chosenNote = $('#chosenNote');
    const stepsEl = $('#steps');
    const tipText = $('#tipText');
    const recipeBackLink = $('#recipeBackLink');
    const recipeBackLabel = $('#recipeBackLabel');

    const originIng = params.get('ing') || '';
    const originFrom = params.get('from') || '';

    if (recipeBackLink) {
      if (originFrom === 'products' && originIng) {
        recipeBackLink.href = 'recipes.html?ing=' + encodeURIComponent(originIng);
        if (recipeBackLabel) recipeBackLabel.textContent = 'До підібраних рецептів';
      } else {
        recipeBackLink.href = 'recipes.html';
        if (recipeBackLabel) recipeBackLabel.textContent = 'Усі рецепти';
      }
    }

    if (categoryEl) categoryEl.textContent = recipe.category;
    titleEl.textContent = recipe.title;
    if (shortEl) shortEl.textContent = recipe.short;
    if (heroEl) {
      heroEl.className = 'recipe-hero ' + recipe.tone;
      const badge = heroEl.querySelector('.badge-cat');
      heroEl.innerHTML = '<span class="media-emoji" id="recipeEmoji" aria-hidden="true">' + recipe.emoji + '</span>' +
        (badge ? badge.outerHTML : '<span class="badge badge-cat">Перевірено</span>');
    }

    function prepKey() { return 'recipePrep:' + recipe.id; }
    function getPrep() {
      const v = store.get(prepKey(), {});
      return {
        ingredients: (v && v.ingredients && typeof v.ingredients === 'object') ? v.ingredients : {},
        steps: (v && v.steps && typeof v.steps === 'object') ? v.steps : {}
      };
    }
    function setPrep(prep) { store.set(prepKey(), prep); }

    function renderMeta() {
      if (!metaEl) return;
      metaEl.innerHTML =
        '<li>' + recipe.time + ' хвилин</li>' +
        '<li>на ' + servings + ' ' + plural(servings, 'порцію', 'порції', 'порцій') + '</li>' +
        '<li>' + escapeHtml(recipe.difficulty) + '</li>';
    }

    let servings = Number(store.get('lastServings', recipe.baseServings)) || recipe.baseServings;
    servings = Math.min(12, Math.max(1, Math.round(servings)));

    const urlRegion = regionById(params.get('region'));
    if (urlRegion) store.set('region', urlRegion.id);
    let region = urlRegion || currentRegion() || REGIONS[0];
    if (region) store.set('region', region.id);

    if (regionSelect) {
      regionSelect.innerHTML = '<option value="">Оберіть регіон</option>' + REGIONS.map((r) =>
        '<option value="' + escapeHtml(r.id) + '"' + (region && r.id === region.id ? ' selected' : '') + '>' + escapeHtml(r.name) + '</option>'
      ).join('');
      if (region) regionSelect.value = region.id;
      regionSelect.addEventListener('change', () => {
        region = regionById(regionSelect.value) || null;
        if (region) {
          store.set('region', region.id);
          if (regionError) { regionError.hidden = true; regionError.textContent = ''; }
        }
        renderPrice();
      });
    }

    function renderIngredients() {
      if (!ingGrid) return;
      const prep = getPrep();
      const doneCount = recipe.ingredients.filter((i) => prep.ingredients[i.id]).length;
      ingGrid.innerHTML =
        '<div class="cook-progress" id="ingProgress">' +
          '<span class="cook-progress-label">Підготовлено: ' + doneCount + ' з ' + recipe.ingredients.length + '</span>' +
          '<button type="button" class="cook-reset" data-reset="ings"' + (doneCount ? '' : ' hidden') + '>Скинути</button>' +
        '</div>' +
        recipe.ingredients.map((ingredient) => {
          const product = PRODUCTS[ingredient.id];
          const pantry = isPantryStaple(ingredient.id);
          const checked = !!prep.ingredients[ingredient.id];
          return (
            '<label class="ing-row ing-check' + (pantry ? ' is-pantry' : '') + (checked ? ' is-done' : '') + '">' +
              '<input class="ing-checkbox" type="checkbox" data-ing-check="' + escapeHtml(ingredient.id) + '"' + (checked ? ' checked' : '') + '>' +
              '<span class="ing-check-ui" aria-hidden="true"></span>' +
              '<span class="ing-name">' + escapeHtml(product ? product.name : ingredient.id) + (pantry ? ' <span class="ing-note">(зазвичай є вдома)</span>' : '') + '</span>' +
              '<span class="ing-qty">' + escapeHtml(qtyLabel(ingredient, recipe, servings)) + '</span>' +
            '</label>'
          );
        }).join('');
      if (servingsText) servingsText.textContent = 'Порції:';
      if (servingsValue) servingsValue.textContent = String(servings);
      renderMeta();
    }

    function updateRecipeSticky() {
      let bar = $('#recipeSticky');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'recipeSticky';
        bar.className = 'sticky-cta';
        bar.innerHTML =
          '<div class="sticky-cta-inner wrap">' +
            '<div class="sticky-cta-meta">' +
              '<span class="sticky-cta-title" id="stickyRecipeTitle"></span>' +
              '<span class="sticky-cta-sub" id="stickyRecipeSub"></span>' +
            '</div>' +
            '<button class="btn btn-primary sticky-cta-btn" type="button" id="stickyCreateBtn">Створити список</button>' +
          '</div>';
        document.body.appendChild(bar);
        const btn = $('#stickyCreateBtn');
        if (btn) btn.addEventListener('click', () => { if (createBtn) createBtn.click(); });
      }
      const t = $('#stickyRecipeTitle');
      const sub = $('#stickyRecipeSub');
      if (t) t.textContent = recipe.title;
      const total = region ? fmtMoney(ingredientsTotal(recipe, servings, region)) : '—';
      if (sub) sub.textContent = servings + ' ' + plural(servings, 'порція', 'порції', 'порцій') + ' · ' + total;
    }

    function renderPrice() {
      const hasRegion = !!region;
      if (costPreview) costPreview.hidden = !hasRegion;
      if (!previewTotal) return;
      if (!hasRegion) { previewTotal.textContent = '—'; updateRecipeSticky(); return; }
      previewTotal.textContent = fmtMoney(ingredientsTotal(recipe, servings, region));
      updateRecipeSticky();
    }

    function renderSteps() {
      if (!stepsEl) return;
      const prep = getPrep();
      const total = (recipe.steps || []).length;
      const done = (recipe.steps || []).filter((_, i) => prep.steps[String(i)]).length;
      const pct = total ? Math.round((done / total) * 100) : 0;

      const progressHtml =
        '<div class="cook-progress cook-progress-steps">' +
          '<span class="cook-progress-label">Виконано кроків: ' + done + ' з ' + total + '</span>' +
          '<button type="button" class="cook-reset" data-reset="steps"' + (done ? '' : ' hidden') + '>Скинути</button>' +
        '</div>' +
        '<div class="cook-bar" aria-hidden="true"><span class="cook-bar-fill" style="width:' + pct + '%"></span></div>';

      stepsEl.innerHTML = (recipe.steps || []).map((step, i) => {
        const checked = !!prep.steps[String(i)];
        return (
          '<li class="step-row-item' + (checked ? ' is-done' : '') + '">' +
            '<label class="step-check">' +
              '<input class="step-checkbox" type="checkbox" data-step-check="' + i + '"' + (checked ? ' checked' : '') + '>' +
              '<span class="step-check-ui" aria-hidden="true"></span>' +
              '<span class="step-num">' + (i + 1) + '</span>' +
              '<span class="step-text">' + escapeHtml(step) + '</span>' +
            '</label>' +
          '</li>'
        );
      }).join('');

      // insert progress before steps list
      let wrap = $('#stepsProgress');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'stepsProgress';
        stepsEl.parentNode.insertBefore(wrap, stepsEl);
      }
      wrap.innerHTML = progressHtml;

      if (tipText) {
        tipText.textContent = recipe.tip || 'Порада: підготуйте всі інгредієнти заздалегідь — так готувати швидше і приємніше.';
      }
    }

    function syncSaveBtn() {
      if (!saveBtn) return;
      const saved = isRecipeSaved(recipe.id);
      saveBtn.classList.toggle('is-saved', saved);
      saveBtn.setAttribute('aria-pressed', String(saved));
      saveBtn.textContent = saved ? 'Збережено' : 'Зберегти рецепт';
    }

    function setServings(next) {
      servings = Math.min(12, Math.max(1, Math.round(next)));
      store.set('lastServings', servings);
      renderIngredients();
      renderPrice();
    }

    // Servings: visible by default
    if (servingsEdit) servingsEdit.hidden = false;
    if (editServings) { editServings.hidden = true; editServings.setAttribute('aria-expanded', 'true'); }

    if (editServings) {
      editServings.addEventListener('click', () => {
        const open = editServings.getAttribute('aria-expanded') === 'true';
        editServings.setAttribute('aria-expanded', String(!open));
        if (servingsEdit) servingsEdit.hidden = open;
      });
    }
    if (doneServings) {
      doneServings.addEventListener('click', () => {
        if (servingsEdit) servingsEdit.hidden = false;
        if (editServings) editServings.setAttribute('aria-expanded', 'true');
      });
    }
    document.addEventListener('click', (event) => {
      const stepBtn = event.target.closest('[data-servings-step]');
      if (!stepBtn) return;
      const step = Number(stepBtn.getAttribute('data-servings-step'));
      if (!Number.isFinite(step)) return;
      setServings(servings + step);
    });

    // ingredient/step checks
    document.addEventListener('change', (event) => {
      const ingCb = event.target.closest('[data-ing-check]');
      if (ingCb) {
        const id = ingCb.getAttribute('data-ing-check');
        const prep = getPrep();
        prep.ingredients[id] = ingCb.checked;
        setPrep(prep);
        renderIngredients();
        return;
      }
      const stepCb = event.target.closest('[data-step-check]');
      if (stepCb) {
        const idx = stepCb.getAttribute('data-step-check');
        const prep = getPrep();
        prep.steps[String(idx)] = stepCb.checked;
        setPrep(prep);
        renderSteps();
      }
    });

    document.addEventListener('click', (event) => {
      const reset = event.target.closest('[data-reset]');
      if (!reset) return;
      const which = reset.getAttribute('data-reset');
      const prep = getPrep();
      if (which === 'ings') prep.ingredients = {};
      if (which === 'steps') prep.steps = {};
      setPrep(prep);
      renderIngredients();
      renderSteps();
    });

    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const nowSaved = toggleSavedRecipe(recipe.id);
        syncSaveBtn();
        toast(nowSaved ? 'Рецепт збережено.' : 'Рецепт прибрано зі збережених.');
      });
    }

    if (chooseBtn) {
      chooseBtn.addEventListener('click', () => {
        store.set('lastRecipe', recipe.id);
        if (chosenNote) { chosenNote.hidden = false; chosenNote.textContent = 'Рецепт обрано. Можна створювати список покупок.'; }
        toast('Рецепт обрано.');
      });
    }

    if (createBtn) {
      createBtn.addEventListener('click', () => {
        const r = region;
        if (!r) {
          if (regionError) { regionError.hidden = false; regionError.textContent = 'Оберіть регіон, щоб порахувати орієнтовну вартість.'; }
          if (regionSelect) regionSelect.focus();
          return;
        }
        const href = 'list.html?id=' + encodeURIComponent(recipe.id) +
          '&servings=' + encodeURIComponent(String(servings)) +
          '&region=' + encodeURIComponent(r.id) +
          (originFrom === 'products' && originIng ? '&from=products&ing=' + encodeURIComponent(originIng) : '');
        window.location.href = href;
      });
    }

    renderIngredients();
    renderPrice();
    renderSteps();
    syncSaveBtn();
    updateRecipeSticky();
  }

  /* ---------- Список покупок ---------- */
  function initList() {
    const shopList = $('#shopList');
    if (!shopList) return;

    const params = new URLSearchParams(window.location.search);
    const recipe = recipeById(params.get('id')) || recipeById(store.get('lastRecipe', null)) || RECIPES[0];
    if (!recipe) return;

    const servingsParam = Number(params.get('servings'));
    let servings = Number.isFinite(servingsParam) && servingsParam >= 1 && servingsParam <= 12
      ? Math.round(servingsParam)
      : (Number(store.get('lastServings', recipe.baseServings)) || recipe.baseServings);
    servings = Math.min(12, Math.max(1, servings));

    const urlRegion = regionById(params.get('region'));
    if (urlRegion) store.set('region', urlRegion.id);
    let region = urlRegion || currentRegion() || REGIONS[0];
    if (region) store.set('region', region.id);

    const originFrom = params.get('from');
    const originIng = params.get('ing') || '';
    const fromProducts = originFrom === 'products' && Boolean(originIng);
    const haveIds = new Set();
    if (fromProducts) {
      originIng.split(/[|,]/).map((part) => part.trim()).filter(Boolean).forEach((part) => {
        const found = classifyProduct(part);
        if (found) haveIds.add(found.id);
      });
    }

    document.title = 'Список покупок — Комора';
    store.set('lastRecipe', recipe.id);

    const summaryArt = $('#summaryArt');
    const summaryName = $('#summaryName');
    const summarySub = $('#summarySub');
    if (summaryArt) { summaryArt.className = 'dish-thumb ' + recipe.tone; summaryArt.textContent = recipe.emoji; }
    if (summaryName) summaryName.textContent = recipe.title;
    if (summarySub) summarySub.textContent = 'на ' + servings + ' ' + plural(servings, 'порцію', 'порції', 'порцій') + ' · ' + recipe.category;

    const listRegion = $('#listRegion');
    if (listRegion) {
      listRegion.innerHTML = REGIONS.map((r) =>
        '<option value="' + escapeHtml(r.id) + '"' + (region && r.id === region.id ? ' selected' : '') + '>' + escapeHtml(r.name) + '</option>'
      ).join('');
      listRegion.addEventListener('change', () => {
        region = regionById(listRegion.value) || REGIONS[0];
        if (region) store.set('region', region.id);
        render();
      });
    }

    const banner = $('#priceBanner');
    const totalSum = $('#totalSum');
    const totalNote = $('#totalNote');
    const count = $('#shopCount');
    const boughtNote = $('#shopBought');
    const copyBtn = $('#copyListBtn');
    const printBtn = $('#printListBtn');
    const shareBtn = $('#shareListBtn');
    const filterWrap = $('#shopFilter');
    const contextBox = $('#shopContext');
    const anotherLink = $('#anotherRecipeLink');
    const customInput = $('#customItemInput');
    const customQty = $('#customItemQty');
    const addCustomBtn = $('#addCustomItemBtn');

    const hasContext = fromProducts && haveIds.size > 0;
    let filterMode = hasContext ? 'missing' : 'all';
    let priceMode = store.get('priceMode', 'item'); // 'item' | 'unit'

    function overrideKey() {
      return 'priceOverrides:' + recipe.id + ':' + servings + ':' + (region ? region.id : 'none');
    }
    function getOverrides() {
      const v = store.get(overrideKey(), {});
      return (v && typeof v === 'object') ? v : {};
    }
    function setOverrides(map) { store.set(overrideKey(), map); }
    function getOverride(id) { return getOverrides()[id] || null; }
    function setOverride(id, patch) {
      const map = getOverrides();
      const cur = map[id] || {};
      const next = Object.assign({}, cur, patch);
      // clean empty
      if ((next.price === null || next.price === undefined || next.price === '') && (next.amount === null || next.amount === undefined || next.amount === '')) {
        delete map[id];
      } else {
        map[id] = next;
      }
      setOverrides(map);
    }

    if (anotherLink && hasContext) {
      anotherLink.href = 'recipes.html?ing=' + encodeURIComponent(originIng);
      anotherLink.textContent = 'До інших рецептів';
    }

    function customKey() { return 'customItems:' + recipe.id; }
    function getCustomItems() {
      const v = store.get(customKey(), []);
      return Array.isArray(v) ? v.filter((x) => x && x.name) : [];
    }
    function setCustomItems(items) { store.set(customKey(), items); }

    function isPantry(ingredient) { return isPantryStaple(ingredient.id); }
    function isHave(ingredient) { return (hasContext && haveIds.has(ingredient.id)) || isPantry(ingredient); }

    function builtInItems() {
      return recipe.ingredients.map((ingredient) => {
        const product = PRODUCTS[ingredient.id];
        const baseCost = lineCost(ingredient, recipe, servings, region);
        const baseAmount = qtyLabel(ingredient, recipe, servings);
        const ov = getOverride(ingredient.id) || {};
        const cost = (ov.price !== undefined && ov.price !== null && ov.price !== '' && Number.isFinite(Number(ov.price))) ? Math.max(0, Math.round(Number(ov.price))) : baseCost;
        const amount = (ov.amount !== undefined && ov.amount !== null && String(ov.amount).trim() !== '') ? String(ov.amount).trim() : baseAmount;
        return {
          kind: 'builtin',
          id: ingredient.id,
          name: product ? product.name : ingredient.id,
          amount: amount,
          cost: cost,
          baseCost: baseCost,
          baseAmount: baseAmount,
          unitLabel: product ? unitPriceLabel(product) : '',
          have: isHave(ingredient),
          pantry: isPantry(ingredient),
          overridden: cost !== baseCost || amount !== baseAmount
        };
      });
    }
    function customListItems() {
      return getCustomItems().map((item) => {
        const ov = getOverride('custom:' + item.id) || {};
        const cost = (ov.price !== undefined && ov.price !== null && ov.price !== '' && Number.isFinite(Number(ov.price))) ? Math.max(0, Math.round(Number(ov.price))) : null;
        const baseAmount = item.qty || '';
        const amount = (ov.amount !== undefined && ov.amount !== null && String(ov.amount).trim() !== '') ? String(ov.amount).trim() : baseAmount;
        return {
          kind: 'custom',
          id: 'custom:' + item.id,
          rawId: item.id,
          name: item.name,
          amount: amount,
          cost: cost,
          baseCost: null,
          baseAmount: baseAmount,
          unitLabel: '',
          have: false,
          pantry: false,
          overridden: cost !== null || amount !== baseAmount
        };
      });
    }

    function allItems() { return builtInItems().concat(customListItems()); }

    function visibleItems() {
      return allItems().filter((item) => !(filterMode === 'missing' && item.have));
    }
    function missingItems() { return allItems().filter((item) => !item.have); }

    function boughtKey() { return 'bought:' + recipe.id + ':' + servings; }
    function getBought() {
      const v = store.get(boughtKey(), []);
      return new Set(Array.isArray(v) ? v : []);
    }
    function setBought(set) { store.set(boughtKey(), Array.from(set)); }

    function renderContext() {
      if (!contextBox) return;
      if (!hasContext) { contextBox.hidden = true; contextBox.innerHTML = ''; return; }
      const missing = missingItems().length;
      const have = allItems().length - missing;
      contextBox.hidden = false;
      contextBox.innerHTML =
        '<p class="shop-context-text">У вас вже є ' + have + ' ' + plural(have, 'продукт', 'продукти', 'продуктів') +
        '. Докупити залишилось ' + missing + '.</p>';
    }

    function renderFilter() {
      if (!filterWrap) return;
      if (!hasContext) { filterWrap.hidden = true; filterWrap.innerHTML = ''; return; }
      filterWrap.hidden = false;
      const missing = missingItems().length;
      const buttons = [
        { id: 'missing', label: 'Тільки докупити (' + missing + ')' },
        { id: 'all', label: 'Увесь список (' + allItems().length + ')' }
      ];
      filterWrap.innerHTML = buttons.map((b) =>
        '<button class="chip' + (filterMode === b.id ? ' is-active' : '') + '" type="button" data-filter="' + b.id + '" aria-pressed="' + (filterMode === b.id) + '">' + b.label + '</button>'
      ).join('');
    }

    function render() {
      if (banner) banner.hidden = !!region;
      const bought = getBought();
      const items = visibleItems();
      const missing = missingItems();

      renderContext();
      renderFilter();

      if (count) count.textContent = items.length + ' ' + plural(items.length, 'позиція', 'позиції', 'позицій');

      // price mode toggle
      let modeWrap = $('#priceModeWrap');
      if (!modeWrap) {
        modeWrap = document.createElement('div');
        modeWrap.id = 'priceModeWrap';
        modeWrap.className = 'price-mode-wrap';
        const hint = document.querySelector('.shop-hint');
        if (hint && hint.parentNode) hint.parentNode.insertBefore(modeWrap, hint.nextSibling);
      }
      modeWrap.innerHTML =
        '<span class="price-mode-label">Ціна:</span>' +
        '<button type="button" class="chip chip-sm' + (priceMode === 'item' ? ' is-active' : '') + '" data-price-mode="item" aria-pressed="' + (priceMode === 'item') + '">за позицію</button>' +
        '<button type="button" class="chip chip-sm' + (priceMode === 'unit' ? ' is-active' : '') + '" data-price-mode="unit" aria-pressed="' + (priceMode === 'unit') + '">за одиницю</button>';

      shopList.innerHTML = items.map((item) => {
        const isBought = bought.has(item.id);
        const amountText = item.amount ? escapeHtml(item.amount) : '';
        const costText = item.cost === null ? '—' : fmtMoney(item.cost);
        const unitText = item.unitLabel ? escapeHtml(item.unitLabel) : '';
        const showUnit = priceMode === 'unit' && unitText;
        const meta = amountText
          ? (showUnit ? (amountText + ' · ' + unitText) : amountText)
          : (item.kind === 'custom' ? 'Свій пункт' : '');
        return (
          '<li class="shop-row' + (isBought ? ' is-bought' : '') + (item.have ? ' is-have' : '') + '">' +
            '<label class="shop-check">' +
              '<input type="checkbox" data-buy="' + escapeHtml(item.id) + '"' + (isBought ? ' checked' : '') + '>' +
              '<span class="shop-check-ui" aria-hidden="true"></span>' +
            '</label>' +
            '<div class="shop-main">' +
              '<span class="shop-name">' + escapeHtml(item.name) + (item.overridden ? ' <span class="shop-edited">(змінено)</span>' : '') + '</span>' +
              '<span class="shop-meta">' + meta + '</span>' +
            '</div>' +
            '<div class="shop-side">' +
              (item.have ? '<span class="shop-tag shop-tag-have">Є вдома</span>' : (hasContext ? '<span class="shop-tag shop-tag-missing">Докупити</span>' : '')) +
              '<span class="shop-price' + (item.cost === null ? ' shop-price-muted' : '') + '">' + costText + '</span>' +
              '<button class="shop-edit" type="button" data-edit="' + escapeHtml(item.id) + '" aria-label="Редагувати кількість або ціну">✎</button>' +
              (item.kind === 'custom' ? '<button class="shop-del" type="button" data-del="' + escapeHtml(item.rawId) + '" aria-label="Прибрати пункт">✕</button>' : '') +
            '</div>' +
          '</li>'
        );
      }).join('');

      const boughtVisible = items.filter((i) => bought.has(i.id)).length;
      if (boughtNote) boughtNote.textContent = boughtVisible ? ('Куплено ' + boughtVisible + ' з ' + items.length) : '';

      const allTotal = allItems().reduce((sum, it) => sum + (it.cost || 0), 0);
      const missingTotal = missingItems().reduce((sum, it) => sum + (it.cost || 0), 0);
      const shownTotal = (filterMode === 'missing' && hasContext) ? missingTotal : allTotal;
      if (totalSum) totalSum.textContent = fmtMoney(shownTotal);
      if (totalNote) {
        const unpricedCustom = customListItems().filter((it) => it.cost === null).length;
        const customNote = unpricedCustom ? ' Власні пункти без ціни: ' + unpricedCustom + '.' : '';
        if (hasContext && filterMode === 'missing') {
          totalNote.textContent = 'Сума за продукти, які треба докупити (' + missing.length + ' ' + plural(missing.length, 'позиція', 'позиції', 'позицій') + '), для регіону «' + (region ? region.name : '') + '». Повний список: ' + fmtMoney(allTotal) + '.' + customNote;
        } else {
          totalNote.textContent = 'Орієнтовна сума для регіону «' + (region ? region.name : '') + '».' + (hasContext ? ' Докупити: ' + fmtMoney(missingTotal) + '.' : '') + customNote;
        }
      }
      updateListSticky(shownTotal, items.length, boughtVisible);
    }

    function updateListSticky(total, itemsCount, boughtVisible) {
      let bar = $('#listSticky');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'listSticky';
        bar.className = 'sticky-cta';
        bar.innerHTML =
          '<div class="sticky-cta-inner wrap">' +
            '<div class="sticky-cta-meta">' +
              '<span class="sticky-cta-title" id="stickyListTitle"></span>' +
              '<span class="sticky-cta-sub" id="stickyListSub"></span>' +
            '</div>' +
            '<div class="sticky-cta-actions">' +
              '<button class="btn btn-outline sticky-cta-btn" type="button" id="stickyCopyBtn">Скопіювати</button>' +
              '<button class="btn btn-primary sticky-cta-btn" type="button" id="stickyShareBtn">Поділитися</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(bar);
        const c = $('#stickyCopyBtn');
        const sh = $('#stickyShareBtn');
        if (c) c.addEventListener('click', () => { const b=$('#copyListBtn'); if(b) b.click(); });
        if (sh) sh.addEventListener('click', () => { const b=$('#shareListBtn'); if(b) b.click(); });
      }
      const t = $('#stickyListTitle');
      const sub = $('#stickyListSub');
      if (t) t.textContent = fmtMoney(total);
      if (sub) sub.textContent = 'Куплено ' + boughtVisible + ' з ' + itemsCount;
    }

    shopList.addEventListener('change', (event) => {
      const cb = event.target.closest('[data-buy]');
      if (!cb) return;
      const id = cb.getAttribute('data-buy');
      const bought = getBought();
      if (cb.checked) bought.add(id); else bought.delete(id);
      setBought(bought);
      render();
    });

    shopList.addEventListener('click', (event) => {
      const del = event.target.closest('[data-del]');
      if (del) {
        const id = del.getAttribute('data-del');
        const items = getCustomItems().filter((x) => String(x.id) !== String(id));
        setCustomItems(items);
        const bought = getBought();
        bought.delete('custom:' + id);
        setBought(bought);
        // also remove override
        const map = getOverrides();
        delete map['custom:' + id];
        setOverrides(map);
        render();
        return;
      }
      const editBtn = event.target.closest('[data-edit]');
      if (editBtn) {
        const id = editBtn.getAttribute('data-edit');
        const item = allItems().find((x) => x.id === id);
        if (!item) return;
        const currentAmount = item.amount || '';
        const currentPrice = (item.cost === null || item.cost === undefined) ? '' : String(item.cost);
        const amount = window.prompt('Кількість / примітка для "' + item.name + '":', currentAmount);
        if (amount === null) return;
        const price = window.prompt('Ціна за позицію (грн). Залиште порожнім, щоб прибрати/не вказувати:', currentPrice);
        if (price === null) return;
        const patch = {};
        patch.amount = amount.trim();
        if (price.trim() === '') patch.price = '';
        else {
          const n = Number(price.replace(',', '.'));
          patch.price = Number.isFinite(n) ? Math.max(0, Math.round(n)) : '';
        }
        setOverride(id, patch);
        render();
      }
    });

    document.addEventListener('click', (event) => {
      const modeBtn = event.target.closest('[data-price-mode]');
      if (!modeBtn) return;
      const mode = modeBtn.getAttribute('data-price-mode');
      if (mode !== 'item' && mode !== 'unit') return;
      priceMode = mode;
      store.set('priceMode', priceMode);
      render();
    });

    if (filterWrap) {
      filterWrap.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-filter]');
        if (!btn) return;
        filterMode = btn.getAttribute('data-filter');
        render();
      });
    }

    function addCustomItem() {
      if (!customInput) return;
      const name = customInput.value.trim();
      const qty = customQty ? customQty.value.trim() : '';
      if (!name) { customInput.focus(); return; }
      const items = getCustomItems();
      items.push({ id: String(Date.now()) + Math.random().toString(16).slice(2), name: name, qty: qty });
      setCustomItems(items);
      customInput.value = '';
      if (customQty) customQty.value = '';
      render();
      customInput.focus();
    }
    if (addCustomBtn) addCustomBtn.addEventListener('click', addCustomItem);
    if (customInput) customInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomItem(); } });
    if (customQty) customQty.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomItem(); } });

    function listText() {
      const items = visibleItems();
      const lines = [];
      lines.push('Комора — список покупок');
      lines.push(recipe.title + ' · на ' + servings + ' ' + plural(servings, 'порцію', 'порції', 'порцій'));
      if (region) lines.push('Регіон: ' + region.name);
      lines.push('');
      items.forEach((item, index) => {
        const have = item.have ? ' (є вдома)' : (hasContext ? ' (докупити)' : '');
        const bought = getBought().has(item.id) ? '✓ ' : '';
        const amount = item.amount ? ' — ' + item.amount : '';
        const price = item.cost === null ? '' : ' (' + fmtMoney(item.cost) + ')';
        lines.push(bought + (index + 1) + '. ' + item.name + amount + price + have);
      });
      const missing = missingItems();
      lines.push('');
      lines.push('Сума (докупити): ' + (region ? fmtMoney(missing.reduce((sum, it) => sum + (it.cost || 0), 0)) : '—'));
      lines.push('Сума (повний список): ' + (region ? fmtMoney(allItems().reduce((sum, it) => sum + (it.cost || 0), 0)) : '—'));
      return lines.join('\n');
    }

    async function copyListText() {
      const text = listText();
      try {
        await navigator.clipboard.writeText(text);
        toast('Список скопійовано.');
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('Список скопійовано.'); }
        catch (err) { toast('Не вдалося скопіювати список.'); }
        document.body.removeChild(ta);
      }
    }

    if (copyBtn) copyBtn.addEventListener('click', copyListText);

    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        const text = listText();
        if (navigator.share) {
          try {
            await navigator.share({ title: 'Список покупок — ' + recipe.title, text: text });
            return;
          } catch (e) {
            // user cancelled or share failed -> fallback to copy
          }
        }
        await copyListText();
      });
    }

    if (printBtn) printBtn.addEventListener('click', () => window.print());

    render();
  }

  /* ---------- Акаунт (локальний) ---------- */
  function getUsers() {
    const v = store.get('users', []);
    return Array.isArray(v) ? v : [];
  }
  function saveUsers(users) { store.set('users', users); }
  function getCurrentUser() {
    const v = store.get('currentUser', null);
    return (v && typeof v === 'object' && v.email) ? v : null;
  }
  function setCurrentUser(user) {
    if (user) store.set('currentUser', { name: user.name, email: user.email });
    else store.set('currentUser', null);
  }
  async function hashPassword(password) {
    const text = String(password);
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // fallback (local-only)
    let h = 0;
    for (let i = 0; i < text.length; i++) { h = ((h << 5) - h) + text.charCodeAt(i); h |= 0; }
    return 'plain:' + h + ':' + text.length;
  }
  function normalizeEmail(email) { return String(email || '').trim().toLowerCase(); }
  function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

  function updateAccountLink() {
    const link = $('#accountLink');
    if (!link) return;
    const user = getCurrentUser();
    if (user) {
      link.textContent = user.name || 'Акаунт';
      link.setAttribute('title', user.email);
      link.setAttribute('aria-label', 'Акаунт: ' + (user.name || user.email));
    } else {
      link.textContent = 'Увійти';
      link.setAttribute('title', 'Увійти або зареєструватися');
      link.setAttribute('aria-label', 'Увійти');
    }
  }

  function initAccount() {
    updateAccountLink();
    const regForm = $('#registerForm');
    const loginForm = $('#loginForm');
    const logoutBtn = $('#logoutBtn');
    if (!regForm && !loginForm) return;

    const regError = $('#regError');
    const loginError = $('#loginError');
    const status = $('#accountStatus');
    const forms = $('#accountForms');
    const logged = $('#accountLogged');
    const nameEl = $('#accountName');
    const emailEl = $('#accountEmail');

    function showError(el, msg) { if (!el) return; el.textContent = msg; el.hidden = !msg; }
    function render() {
      const user = getCurrentUser();
      if (forms) forms.hidden = !!user;
      if (logged) logged.hidden = !user;
      if (status) status.hidden = true;
      if (user) {
        if (nameEl) nameEl.textContent = user.name || 'Користувач';
        if (emailEl) emailEl.textContent = user.email || '';
      }
      updateAccountLink();
    }

    if (regForm) {
      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showError(regError, '');
        const name = ($('#regName').value || '').trim();
        const email = normalizeEmail($('#regEmail').value);
        const password = String($('#regPassword').value || '');
        if (name.length < 2) { showError(regError, 'Введіть ім’я (мінімум 2 символи).'); return; }
        if (!validEmail(email)) { showError(regError, 'Введіть коректний email.'); return; }
        if (password.length < 6) { showError(regError, 'Пароль має містити щонайменше 6 символів.'); return; }
        const users = getUsers();
        if (users.some((u) => normalizeEmail(u.email) === email)) {
          showError(regError, 'Акаунт з цим email вже існує. Спробуйте увійти.');
          return;
        }
        const passwordHash = await hashPassword(password);
        const user = { name, email, passwordHash, createdAt: Date.now() };
        users.push(user);
        saveUsers(users);
        setCurrentUser(user);
        regForm.reset();
        toast('Акаунт створено.');
        render();
      });
    }

    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showError(loginError, '');
        const email = normalizeEmail($('#loginEmail').value);
        const password = String($('#loginPassword').value || '');
        if (!validEmail(email)) { showError(loginError, 'Введіть коректний email.'); return; }
        if (!password) { showError(loginError, 'Введіть пароль.'); return; }
        const users = getUsers();
        const user = users.find((u) => normalizeEmail(u.email) === email);
        if (!user) { showError(loginError, 'Акаунт не знайдено. Зареєструйтесь.'); return; }
        const passwordHash = await hashPassword(password);
        if (user.passwordHash !== passwordHash) { showError(loginError, 'Неправильний пароль.'); return; }
        setCurrentUser(user);
        loginForm.reset();
        toast('Вхід виконано.');
        render();
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        setCurrentUser(null);
        toast('Ви вийшли з акаунта.');
        render();
      });
    }

    render();
  }

  /* ---------- Тема ---------- */
  function applyTheme(theme, persist) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    if (persist) store.set('theme', t);
    const btn = $('#themeToggle');
    if (btn) {
      const isDark = t === 'dark';
      btn.setAttribute('aria-pressed', String(isDark));
      btn.setAttribute('aria-label', isDark ? 'Увімкнути світлу тему' : 'Увімкнути темну тему');
      btn.setAttribute('title', isDark ? 'Світла тема' : 'Темна тема');
      btn.textContent = isDark ? '☀️' : '🌙';
    }
  }

  function initTheme() {
    const saved = store.get('theme', null);
    const preferred = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    applyTheme(saved || preferred, false);
    const btn = $('#themeToggle');
    if (btn) {
      btn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        applyTheme(current === 'dark' ? 'light' : 'dark', true);
      });
    }
  }

  /* ---------- Boot ---------- */
  function boot() {
    initTheme();
    initHelp();
    updateAccountLink();
    const page = document.body.getAttribute('data-page');
    if (page === 'home') initHome();
    if (page === 'products') initProducts();
    if (page === 'recipes') initRecipes();
    if (page === 'recipe') initRecipe();
    if (page === 'list') initList();
    if (page === 'account') initAccount();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

})();
