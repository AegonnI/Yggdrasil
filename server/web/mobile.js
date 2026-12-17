export const mobileViewport = matchMedia('(max-width: 760px), (max-height: 520px) and (pointer: coarse)');

export function installMobileTree() {
  const header = document.querySelector('body > header');
  const canvas = document.getElementById('canvas');
  const canvasLabel = canvas.getAttribute('aria-label');
  const controls = document.querySelector('.canvas-bottom > div');
  const dialog = document.createElement('dialog');
  const title = document.createElement('h2');
  const titlebar = document.createElement('div');
  const content = document.createElement('div');
  dialog.id = 'family-mobile-sheet';
  title.id = 'family-mobile-heading';
  dialog.setAttribute('aria-labelledby', title.id);
  titlebar.className = 'family-mobile-title';
  content.className = 'family-mobile-content';

  function button(text, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.onclick = action;
    return element;
  }

  const menu = button('Меню', () => open('menu', menu));
  const person = button('Карточка', () => open('person', person));
  const close = button('Готово', () => dialog.close());
  close.autofocus = true;
  person.setAttribute('data-selection', '');
  person.disabled = true;
  for (const opener of [menu, person]) {
    opener.className = 'family-mobile-trigger';
    opener.hidden = true;
    opener.setAttribute('aria-haspopup', 'dialog');
    opener.setAttribute('aria-controls', dialog.id);
    opener.setAttribute('aria-expanded', 'false');
  }
  const selection=document.createElement('small');
  selection.id='mobile-selection';
  header.querySelector('.project-title').append(selection);
  const mode = button('Править', () => document.getElementById('view-mode').click());
  mode.id = 'mobile-mode';
  person.id = 'mobile-person';
  const syncMode = () => {
    const viewing = document.body.classList.contains('viewing');
    mode.textContent = viewing ? 'Править' : 'Просмотр';
    mode.title = viewing ? 'Перейти к редактированию' : 'Перейти к просмотру';
    document.getElementById('show-stats').textContent = mobileViewport.matches ? 'Статистика' : 'Статистика дерева';
    person.hidden = viewing || !mobileViewport.matches;
    mode.hidden = !mobileViewport.matches;
  };
  document.addEventListener('tree-mode',syncMode);
  header.append(mode,menu);
  controls.append(person);
  titlebar.append(title, close);
  dialog.append(titlebar, content);
  document.body.append(dialog);

  const panels = {
    menu: [header.querySelector('nav'), document.querySelector('.house-filter-label'), document.querySelector('.tools')],
    person: [document.querySelector('.inspector')],
  };
  let relocated = [], activeButton;

  function open(panel, opener) {
    if (!mobileViewport.matches || dialog.open) return;
    dialog.dataset.panel = panel;
    title.textContent = panel === 'menu' ? 'Инструменты' : 'Карточка человека';
    const elements = panels[panel].map(element => {
      if (element.matches('.tools') && document.body.classList.contains('viewing') && !matchMedia('(max-height:520px)').matches) {
        return document.getElementById('relatives-panel');
      }
      return element;
    });
    relocated = elements.map(element => {
      const origin = document.createComment('Положение панели дерева');
      element.before(origin);
      content.append(element);
      return { element, origin };
    });
    activeButton = opener;
    activeButton.setAttribute('aria-expanded', 'true');
    content.scrollTop = 0;
    dialog.showModal();
  }

  dialog.addEventListener('close', () => {
    for (const { element, origin } of relocated) origin.replaceWith(element);
    relocated = [];
    activeButton?.setAttribute('aria-expanded', 'false');
    activeButton = undefined;
  });
  const showTreeAfter = new Set(['undo', 'redo', 'root', 'child', 'create-primary-parent', 'ego-focus',
    'manage-houses', 'gallery', 'show-stats', 'birth-map', 'house-lists']);
  dialog.addEventListener('click', event => {
    const action = event.target.closest('button');
    if (event.target === dialog || (dialog.dataset.panel === 'menu' && showTreeAfter.has(action?.id)) || action?.classList.contains('relative-jump')) dialog.close();
  });
  document.getElementById('house-filter').addEventListener('change', () => { if (dialog.open) dialog.close(); });

  const shortFilters={ancestors:'Предки',descendants:'Потомки',blood:'Кровные',family:'Семья',pets:'С питомцами'};
  function updateLayout() {
    const compact = mobileViewport.matches;
    if (!compact && dialog.open) dialog.close();
    document.body.classList.toggle('family-mobile', compact);
    for (const option of document.getElementById('filter').options) {
      if (compact && shortFilters[option.value]) option.label=shortFilters[option.value];
      else option.removeAttribute('label');
    }
    menu.hidden = !compact;
    syncMode();
    canvas.setAttribute('aria-label', compact ? 'Семейное дерево. Сдвиг одним пальцем, масштаб двумя, касание выбирает человека.' : canvasLabel);
  }
  mobileViewport.addEventListener('change', updateLayout);
  updateLayout();
  return { enabled: () => mobileViewport.matches };
}
