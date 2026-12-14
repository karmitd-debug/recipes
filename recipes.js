const categories = [
  ['meat', 'בשר', /בשר|[עא]וף|עופות|קציצות בשר|סטייק|פרגיות|אנטריקוט|אסאדו|שניצל|כבש|הודו|chicken|beef|steak|lamb|turkey/i],
  ['fish', 'דגים', /דגים?|סלמון|טונה|דניס|לברק|אמנון|בקלה|סרדין|salmon|tuna|fish|tilapia/i],
  ['salads', 'סלטים', /סלט|salad|coleslaw/i],
  ['desserts', 'קינוחים', /קינוח|עוג[הת]|עוגות|עוגיו?ת|בראוניז|גליד[הת]|שוקולד|טירמיסו|dessert|cake|cookie|brownie/i],
  ['soups', 'מרקים', /מרק|soup|gazpacho/i],
  ['baking', 'מאפים', /מ[אא]פ[הים]|בצק|לחם|חל[הת]|לחמני|עוג[הת]|עוגות|עוגיו?ת|בורקס|פשטיד|מאפין|פיצ[הת]|קרואסון|bread|cake|cookie|pizza|muffin|pastry/i],
  ['vegetarian', 'צמחוני', /צמחוני|טבעוני|טופו|עדשי[םן]|חומוס|קטניות|ירקות|כרובית|vegetarian|vegan|tofu|lentil|chickpea/i],
  ['misc', 'שונות'],
];
const byId = (id) => document.getElementById(id);
const editor = byId('editor');
const details = byId('details');
const shareDialog = byId('share-dialog');
const form = byId('recipe-form');
const fields = form.elements;
const maxImageSize = 12 * 1024 * 1024;
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
let recipes = [];
let category = '';
let triedOnly = false;
let editing = null;
let showing = null;
let attachments = [];
let attachmentUrls = [];
let manualCategories = false;
let toastTimer;
let installPrompt;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('personal-recipe-book', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('recipes', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database upgrade blocked'));
  });
}

async function transaction(mode, operation) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('recipes', mode);
      const request = operation(tx.objectStore('recipes'));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  } finally {
    db.close();
  }
}

function recipeUrl(text) {
  const value = text.trim();
  if (!value) return null;
  try {
    const url = new URL(/^[\p{L}\d.-]+\.[\p{L}]{2,}(?:[/?#]|$)/u.test(value) ? 'https://' + value : value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function sharedUrl(urlValue, text) {
  const direct = recipeUrl(urlValue);
  if (direct) return direct.href;
  const snippet = text.match(/https?:\/\/[^\s<>"“”]+/iu)?.[0];
  return recipeUrl(snippet?.replace(/[.,;!׳״»]+$/u, '') || text)?.href || '';
}

function consumeSharedRecipe() {
  if (editor.open || details.open || shareDialog.open) return;
  const payload = new URLSearchParams(location.hash.slice(1));
  if (payload.get('share') !== '1') return;
  history.replaceState(history.state, '', location.pathname + location.search);
  const title = (payload.get('title') || '').trim();
  const url = sharedUrl(payload.get('url') || '', payload.get('text') || '') || sharedUrl('', title);
  if (!url) {
    notify('השיתוף לא כלל קישור למתכון.');
    return;
  }
  openEditor(null, { url, title: sharedUrl('', title) ? '' : title.slice(0, 150) });
}

function suggestionsFrom(title, link, recipeText) {
  const url = recipeUrl(link);
  let path = url?.pathname || '';
  try { path = decodeURIComponent(path); } catch { /* Keep the original path. */ }
  const keywords = [title, path, recipeText].join(' ');
  const matches = categories.filter(([, , rule]) => rule?.test(keywords));
  return matches.filter(([key]) => key !== 'vegetarian' || !matches.some(([other]) => ['meat', 'fish'].includes(other)));
}

function updateSuggestions() {
  const matches = suggestionsFrom(fields.title.value, fields.url.value, fields.recipe.value);
  byId('suggestions').textContent = matches.length
    ? 'הצעה: ' + matches.map(([, label]) => label).join(', ')
    : 'כשיש רמז בשם, בקישור או בטקסט, נציע קטגוריות. אפשר גם לבחור ידנית.';
  if (manualCategories) return;
  const keys = matches.map(([key]) => key);
  for (const input of byId('choices').querySelectorAll('input')) input.checked = keys.includes(input.value);
}

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3600);
}

function initializeCategories() {
  for (const [key, label] of categories) {
    const tile = element('button', undefined, 'tile');
    tile.type = 'button';
    tile.dataset.category = key;
    tile.setAttribute('aria-pressed', 'false');
    const food = element('span', undefined, 'food');
    food.dataset.food = key;
    food.setAttribute('aria-hidden', 'true');
    tile.append(food, element('span', label, 'tile-name'));
    tile.onclick = () => {
      category = category === key ? '' : key;
      render();
    };
    byId('tiles').append(tile);

    const choice = element('label', undefined, 'check');
    const input = element('input');
    input.type = 'checkbox';
    input.value = key;
    input.onchange = () => { manualCategories = true; };
    choice.append(input, document.createTextNode(label));
    byId('choices').append(choice);
  }
}

function sourceLink(urlText) {
  const url = recipeUrl(urlText);
  if (!url) return null;
  const link = element('a', 'פתיחת המתכון במקור');
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function chips(recipe) {
  const group = element('div', undefined, 'chips');
  for (const [key, label] of categories) {
    if (recipe.categories.includes(key)) group.append(element('span', label, 'chip'));
  }
  if (recipe.tried) group.append(element('span', '✓ ניסיתי', 'chip tried'));
  return group;
}

function render() {
  const query = byId('search').value.trim().toLocaleLowerCase('he');
  for (const tile of byId('tiles').children) tile.setAttribute('aria-pressed', String(tile.dataset.category === category));
  byId('reset-category').setAttribute('aria-pressed', String(!category && !triedOnly));
  byId('tried-filter').setAttribute('aria-pressed', String(triedOnly));
  const label = categories.find(([key]) => key === category)?.[1];
  byId('collection-title').textContent = label || 'כל המתכונים';
  const filtered = recipes.filter((recipe) =>
    (!category || recipe.categories.includes(category)) &&
    (!triedOnly || recipe.tried) &&
    [recipe.title, recipe.notes, recipe.recipe, recipe.url].join(' ').toLocaleLowerCase('he').includes(query)
  );
  byId('count').textContent = filtered.length === 1 ? 'מתכון אחד' : filtered.length + ' מתכונים';
  const cards = byId('cards');
  cards.replaceChildren();
  for (const recipe of filtered) {
    const card = element('article', undefined, 'card');
    const heading = element('h3');
    const open = element('button', recipe.title, 'open');
    open.type = 'button';
    open.onclick = () => openDetails(recipe);
    heading.append(open);
    card.append(heading, chips(recipe));
    if (recipe.notes) card.append(element('p', recipe.notes.length > 130 ? recipe.notes.slice(0, 130) + '…' : recipe.notes));
    const source = sourceLink(recipe.url);
    if (source) card.append(source);
    else if (recipe.attachments.length) card.append(element('p', 'מתכון מצולם', 'hint'));
    cards.append(card);
  }
  const empty = byId('empty');
  empty.hidden = Boolean(filtered.length);
  empty.textContent = recipes.length
    ? 'אין מתכונים שמתאימים לסינון הזה.'
    : 'כאן יופיעו המתכונים שתשמרי. לחצי על ״מתכון חדש״ כדי להוסיף את הראשון.';
}

function clearAttachmentUrls() {
  for (const url of attachmentUrls) URL.revokeObjectURL(url);
  attachmentUrls = [];
}

function showAttachments(target, files, editable) {
  clearAttachmentUrls();
  target.replaceChildren();
  files.forEach((file, index) => {
    const figure = element('figure', undefined, 'attachment');
    const picture = element('img');
    const url = URL.createObjectURL(file);
    attachmentUrls.push(url);
    picture.src = url;
    picture.alt = 'צילום מסך ' + (index + 1);
    figure.append(picture);
    if (editable) {
      const remove = element('button', 'הסרת צילום מסך ' + (index + 1), 'quiet');
      remove.type = 'button';
      remove.onclick = () => {
        attachments.splice(index, 1);
        showAttachments(target, attachments, true);
      };
      figure.append(remove);
    } else {
      const full = element('a', 'פתיחה בגודל מלא');
      full.href = url;
      full.target = '_blank';
      full.rel = 'noopener';
      figure.append(full);
    }
    target.append(figure);
  });
}

function openEditor(recipe = null, shared = null) {
  editing = recipe;
  form.reset();
  byId('form-error').hidden = true;
  byId('editor-title').textContent = recipe ? 'עריכת מתכון' : 'מתכון חדש';
  manualCategories = Boolean(recipe);
  attachments = [...(recipe?.attachments || [])];
  for (const name of ['url', 'title', 'notes', 'recipe']) fields[name].value = recipe?.[name] || shared?.[name] || '';
  fields.tried.checked = Boolean(recipe?.tried);
  for (const input of byId('choices').querySelectorAll('input')) input.checked = Boolean(recipe?.categories.includes(input.value));
  updateSuggestions();
  showAttachments(byId('attachments'), attachments, true);
  editor.showModal();
}

function openDetails(recipe) {
  showing = recipe;
  byId('detail-title').textContent = recipe.title;
  const body = byId('detail-body');
  body.replaceChildren(chips(recipe));
  const source = sourceLink(recipe.url);
  if (source) body.append(source);
  for (const [label, value] of [['הערות שלי', recipe.notes], ['טקסט המתכון', recipe.recipe]]) {
    if (!value) continue;
    const section = element('section');
    section.append(element('h3', label), element('p', value, 'recipe-text'));
    body.append(section);
  }
  if (recipe.attachments.length) {
    const gallery = element('div', undefined, 'attachments');
    body.append(gallery);
    showAttachments(gallery, recipe.attachments, false);
  }
  details.showModal();
}

function formError(message) {
  const error = byId('form-error');
  error.textContent = message;
  error.hidden = !message;
  if (message) error.scrollIntoView({ block: 'nearest' });
}

async function refresh() {
  recipes = (await transaction('readonly', (store) => store.getAll())).sort((a, b) => b.updatedAt - a.updatedAt);
  render();
}

form.onsubmit = async (event) => {
  event.preventDefault();
  const linkText = fields.url.value.trim();
  const url = recipeUrl(linkText);
  const recipeText = fields.recipe.value.trim();
  if (linkText && !url) { formError('הדביקי קישור תקין למתכון או השאירי את השדה ריק.'); fields.url.focus(); return; }
  if (!url && !recipeText && !attachments.length) { formError('כדי לשמור מתכון, צרפי תמונה או הוסיפי קישור או טקסט.'); return; }
  formError('');
  const record = {
    id: editing?.id || crypto.randomUUID(),
    title: fields.title.value.trim() || url?.hostname.replace(/^www\./, '') || (attachments.length ? 'מתכון מצולם' : 'מתכון ללא שם'),
    url: url?.href || '',
    notes: fields.notes.value.trim(),
    recipe: recipeText,
    tried: fields.tried.checked,
    categories: [...byId('choices').querySelectorAll('input:checked')].map((input) => input.value),
    attachments: [...attachments],
    updatedAt: Date.now(),
  };
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    await transaction('readwrite', (store) => store.put(record));
    if (category && !record.categories.includes(category)) category = '';
    if (!record.tried) triedOnly = false;
    byId('search').value = '';
    editor.close();
    await refresh();
    notify('המתכון נשמר');
  } catch {
    if (editor.open) formError('השמירה נכשלה. בדקי אם יש מקום פנוי במכשיר ונסי שוב.');
    else notify('המתכון נשמר. טעינה מחדש תעדכן את הרשימה.');
  } finally {
    submit.disabled = false;
  }
};

byId('pictures').onchange = (event) => {
  const files = [...event.target.files];
  const accepted = files.filter((file) => imageTypes.includes(file.type) && file.size <= maxImageSize);
  attachments.push(...accepted);
  showAttachments(byId('attachments'), attachments, true);
  formError(files.length === accepted.length ? '' : 'אפשר לשמור תמונות JPG, PNG, WebP או GIF, עד 12 מ״ב לתמונה.');
  event.target.value = '';
};

function imageToData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function exportRecipes() {
  const button = byId('export');
  button.disabled = true;
  try {
    const current = await transaction('readonly', (store) => store.getAll());
    const data = await Promise.all(current.map(async (recipe) => ({
      ...recipe,
      attachments: await Promise.all(recipe.attachments.map(imageToData)),
    })));
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, recipes: data })], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = 'recipes-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch {
    byId('backup-dialog').close();
    notify('לא הצלחנו ליצור קובץ גיבוי.');
  } finally {
    button.disabled = false;
  }
}

function restoreRecipe(record) {
  const linkText = typeof record?.url === 'string' ? record.url.trim() : '';
  const url = recipeUrl(linkText);
  if (!record || (linkText && !url) || typeof record.id !== 'string' || !record.id || typeof record.title !== 'string' ||
      !Array.isArray(record.categories) || !Array.isArray(record.attachments)) throw new Error('Invalid recipe');
  const recipeText = typeof record.recipe === 'string' ? record.recipe : '';
  if (!url && !recipeText.trim() && !record.attachments.length) throw new Error('Empty recipe');
  const images = record.attachments.map((data) => {
    const match = typeof data === 'string' && /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
    if (!match || match[2].length > Math.ceil(maxImageSize / 3) * 4) throw new Error('Invalid image');
    const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
    if (bytes.length > maxImageSize) throw new Error('Image too large');
    return new Blob([bytes], { type: match[1] });
  });
  return {
    id: record.id,
    title: record.title.slice(0, 150),
    url: url?.href || '',
    notes: typeof record.notes === 'string' ? record.notes : '',
    recipe: recipeText,
    tried: record.tried === true,
    categories: categories.map(([key]) => key).filter((key) => record.categories.includes(key)),
    attachments: images,
    updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now(),
  };
}

byId('import').onchange = async (event) => {
  const input = event.target;
  const [file] = input.files;
  if (!file) return;
  input.disabled = true;
  try {
    const backup = JSON.parse(await file.text());
    if (backup?.version !== 1 || !Array.isArray(backup.recipes)) throw new Error('Invalid backup');
    const restored = backup.recipes.map(restoreRecipe);
    let added = 0;
    await transaction('readwrite', (store) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        const known = new Set(keys.result);
        for (const recipe of restored) {
          if (known.has(recipe.id)) continue;
          store.add(recipe);
          known.add(recipe.id);
          added++;
        }
      };
    });
    await refresh();
    byId('backup-dialog').close();
    notify(added ? 'שוחזרו ' + added + ' מתכונים' : 'כל המתכונים בגיבוי כבר נמצאים באוסף.');
  } catch {
    byId('backup-dialog').close();
    notify('השחזור נכשל. בדקי שזה קובץ גיבוי של האפליקציה ושיש מקום פנוי.');
  } finally {
    input.disabled = false;
    input.value = '';
  }
};

for (const field of [fields.title, fields.url, fields.recipe]) field.addEventListener('input', updateSuggestions);
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();
for (const dialog of [editor, details]) dialog.addEventListener('close', () => {
  if (!editor.open && !details.open) clearAttachmentUrls();
});
byId('add').onclick = () => openEditor();
byId('share-help').onclick = () => {
  byId('share-error').hidden = true;
  shareDialog.showModal();
};
byId('read-share').onclick = async () => {
  const status = byId('share-error');
  status.hidden = true;
  let url;
  try {
    url = sharedUrl('', await navigator.clipboard.readText());
  } catch {
    status.textContent = 'כדי לקלוט קישור, אשרי את בקשת ההדבקה. אפשר גם להדביק אותו בשדה הקישור של מתכון חדש.';
    status.hidden = false;
    return;
  }
  if (!url) {
    status.textContent = 'לא נמצא קישור בלוח. בחרי שוב בקיצור השיתוף מתוך הפוסט או האתר.';
    status.hidden = false;
    return;
  }
  if (!shareDialog.open) return;
  shareDialog.close();
  openEditor(null, { url });
};
window.addEventListener('hashchange', consumeSharedRecipe);
for (const dialog of [editor, details, shareDialog]) dialog.addEventListener('close', consumeSharedRecipe);
byId('search').oninput = render;
byId('reset-category').onclick = () => { category = ''; triedOnly = false; render(); };
byId('tried-filter').onclick = () => { triedOnly = !triedOnly; render(); };
byId('edit').onclick = () => { details.close(); openEditor(showing); };
byId('remove').onclick = async () => {
  if (!confirm('למחוק את המתכון ואת צילומי המסך ששמרת לצידו?')) return;
  const button = byId('remove');
  button.disabled = true;
  try {
    await transaction('readwrite', (store) => store.delete(showing.id));
    details.close();
    await refresh();
    notify('המתכון נמחק');
  } catch {
    details.close();
    notify('לא הצלחנו לעדכן את הרשימה. נסי לטעון מחדש.');
  } finally {
    button.disabled = false;
  }
};
byId('backup').onclick = () => byId('backup-dialog').showModal();
byId('export').onclick = exportRecipes;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  byId('install').hidden = false;
});
byId('install').onclick = async () => {
  const prompt = installPrompt;
  installPrompt = null;
  byId('install').hidden = true;
  if (prompt) await prompt.prompt();
};
window.addEventListener('appinstalled', () => { byId('install').hidden = true; });

initializeCategories();
consumeSharedRecipe();
refresh().catch(() => { render(); notify('לא הצלחנו לפתוח את האוסף המקומי.'); });
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('Offline setup:', error));
}
