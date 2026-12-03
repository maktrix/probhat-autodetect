/**
 * The draft switcher.
 *
 * A panel that lists the user's drafts and lets them move between them:
 * open a different one, make a new one, duplicate the current one, rename
 * it, or delete it.
 *
 * The switcher decides nothing about what a draft *is* — the {@link DraftStore}
 * owns that — and it never touches the editor directly. It hands the
 * application the name of the draft the user asked for, and the application
 * does the saving and loading. That keeps the switcher testable on its own:
 * a test can drive it with a store and a callback, and never touch
 * CodeMirror.
 *
 * The panel is a plain `div` appended to the document body. It closes on
 * Escape and on a click on the backdrop, the same way the settings drawer
 * does, so the two behave alike.
 *
 * The one thing the switcher does decide is *when* to redraw. The list is
 * drawn from the store, so it is redrawn after every action that could have
 * changed it, and on demand through {@link DraftSwitcher.refresh}.
 */

import type { DraftStore } from './drafts';

/**
 * What the switcher tells the application.
 */
export interface DraftSwitcherHandlers {
  /**
   * The user asked to open a different draft.
   *
   * The application saves the outgoing draft, loads the new one into the
   * editor, and redraws the switcher.
   *
   * @param name The draft to open.
   */
  onOpen?: (name: string) => void;
  /**
   * The user asked to make a new draft.
   *
   * @param name The new draft's name.
   */
  onCreate?: (name: string) => void;
  /**
   * The user asked to delete a draft.
   *
   * @param name The draft to delete.
   */
  onDelete?: (name: string) => void;
  /**
   * The user asked to rename a draft.
   *
   * @param from The draft's current name.
   * @param to The new name.
   */
  onRename?: (from: string, to: string) => void;
}

/**
 * The switcher's element and the things it does.
 */
export interface DraftSwitcher {
  /** The element holding the panel. */
  readonly element: HTMLElement;
  /** Show the panel. */
  open: () => void;
  /** Hide the panel. */
  close: () => void;
  /** Is the panel showing? */
  readonly visible: boolean;
  /** Re-read the drafts and redraw the list. */
  refresh: () => void;
  /** Remove the panel from the DOM. */
  destroy: () => void;
}

/**
 * Create the draft switcher.
 *
 * @param parent The element to append the panel to.
 * @param store The drafts the switcher reads.
 * @param handlers What the actions do.
 */
export function createDraftSwitcher(
  parent: HTMLElement,
  store: DraftStore,
  handlers: DraftSwitcherHandlers = {},
): DraftSwitcher {
  const element = document.createElement('div');
  element.className = 'draft-panel';
  element.hidden = true;
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-modal', 'false');
  element.setAttribute('aria-label', 'Drafts');

  const backdrop = document.createElement('div');
  backdrop.className = 'draft-panel__backdrop';

  const panel = document.createElement('div');
  panel.className = 'draft-panel__body';

  element.appendChild(backdrop);
  element.appendChild(panel);

  parent.appendChild(element);

  /** The list of drafts. */
  const listElement = document.createElement('ul');
  listElement.className = 'draft-panel__list';

  /**
   * Redraw the whole panel.
   */
  function refresh(): void {
    panel.replaceChildren();

    panel.appendChild(heading('Drafts'));

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'draft-panel__close';
    closeButton.textContent = 'Close';
    closeButton.addEventListener('click', () => close());
    panel.appendChild(closeButton);

    panel.appendChild(
      paragraph(
        'Your work is saved as you type. Each draft is a separate document; switching between them saves the one you are leaving.',
      ),
    );

    panel.appendChild(sectionTitle('Open a draft'));
    panel.appendChild(listElement);
    renderList();

    // --- A new draft --------------------------------------------------------
    panel.appendChild(sectionTitle('New draft'));

    const createRow = document.createElement('div');
    createRow.className = 'draft-panel__add';

    const createInput = document.createElement('input');
    createInput.type = 'text';
    createInput.className = 'draft-panel__input draft-panel__create';
    createInput.placeholder = 'draft name';
    createInput.setAttribute('aria-label', 'New draft name');

    const createButton = document.createElement('button');
    createButton.type = 'button';
    createButton.className = 'draft-panel__button';
    createButton.textContent = 'Create';
    createButton.addEventListener('click', () => {
      const name = createInput.value.trim();
      if (name.length === 0) return;
      createInput.value = '';
      handlers.onCreate?.(name);
    });

    createRow.appendChild(createInput);
    createRow.appendChild(createButton);
    panel.appendChild(createRow);

    // --- The current draft's own actions ------------------------------------
    const current = store.currentName;

    panel.appendChild(sectionTitle(`Actions on “${current}”`));

    const actionRow = document.createElement('div');
    actionRow.className = 'draft-panel__actions';

    const renameInput = document.createElement('input');
    renameInput.type = 'text';
    renameInput.className = 'draft-panel__input draft-panel__rename';
    renameInput.value = current;
    renameInput.setAttribute('aria-label', 'New name for the current draft');

    const renameButton = document.createElement('button');
    renameButton.type = 'button';
    renameButton.className = 'draft-panel__button';
    renameButton.textContent = 'Rename';
    renameButton.addEventListener('click', () => {
      const name = renameInput.value.trim();
      if (name.length === 0) return;
      handlers.onRename?.(current, name);
    });

    const duplicateButton = document.createElement('button');
    duplicateButton.type = 'button';
    duplicateButton.className = 'draft-panel__button';
    duplicateButton.textContent = 'Duplicate';
    duplicateButton.addEventListener('click', () => {
      handlers.onCreate?.(`${current} copy`);
    });

    actionRow.appendChild(renameInput);
    actionRow.appendChild(renameButton);
    actionRow.appendChild(duplicateButton);
    panel.appendChild(actionRow);

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'draft-panel__button draft-panel__button--danger';
    deleteButton.textContent = 'Delete this draft';
    deleteButton.addEventListener('click', () => {
      handlers.onDelete?.(current);
    });
    panel.appendChild(deleteButton);
  }

  /**
   * Draw the list of drafts.
   */
  function renderList(): void {
    listElement.replaceChildren();

    const drafts = store.list();

    if (drafts.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'draft-panel__list-empty';
      empty.textContent = 'There are no drafts yet.';
      listElement.appendChild(empty);
      return;
    }

    for (const draft of drafts) {
      const item = document.createElement('li');
      item.className = 'draft-panel__list-item';
      item.dataset.draft = draft.name;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'draft-panel__list-open';
      button.dataset.draft = draft.name;
      button.textContent = draft.name;
      button.setAttribute('aria-label', `Open the draft ${draft.name}`);

      const isCurrent = draft.name === store.currentName;
      button.setAttribute('aria-current', String(isCurrent));
      button.classList.toggle('draft-panel__list-open--current', isCurrent);

      button.addEventListener('click', () => {
        handlers.onOpen?.(draft.name);
      });

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'draft-panel__list-remove';
      removeButton.dataset.draft = draft.name;
      removeButton.textContent = '×';
      removeButton.setAttribute('aria-label', `Delete the draft ${draft.name}`);
      removeButton.addEventListener('click', () => {
        handlers.onDelete?.(draft.name);
      });

      item.appendChild(button);
      item.appendChild(removeButton);
      listElement.appendChild(item);
    }
  }

  /**
   * Show the panel.
   */
  function open(): void {
    refresh();
    element.hidden = false;
  }

  /**
   * Hide the panel.
   */
  function close(): void {
    element.hidden = true;
  }

  backdrop.addEventListener('click', () => close());

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !element.hidden) {
      close();
    }
  });

  return {
    element,
    open,
    close,
    get visible(): boolean {
      return !element.hidden;
    },
    refresh,
    destroy: () => element.remove(),
  };
}

/**
 * Build a heading.
 */
function heading(text: string): HTMLElement {
  const element = document.createElement('h2');
  element.className = 'draft-panel__title';
  element.textContent = text;
  return element;
}

/**
 * Build a section title.
 */
function sectionTitle(text: string): HTMLElement {
  const element = document.createElement('h3');
  element.className = 'draft-panel__section';
  element.textContent = text;
  return element;
}

/**
 * Build a paragraph of explanatory text.
 */
function paragraph(text: string): HTMLElement {
  const element = document.createElement('p');
  element.className = 'draft-panel__text';
  element.textContent = text;
  return element;
}
