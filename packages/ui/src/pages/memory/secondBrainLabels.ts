/**
 * The Second brain tab's words (the decisions of 2026-11-28:
 * "a lot of people are used to second brain"). Each one is a named constant with a test, so the name and the two
 * subtitles that tell the tabs apart change in one place.
 */
export const SECOND_BRAIN_LABEL = 'Second brain';
export const SECOND_BRAIN_SUBTITLE = 'What your companion has learned';
export const NOTEBOOK_LABEL = 'Notebook';
export const NOTEBOOK_SUBTITLE = 'What you asked it to write down';

export const GENERAL_TITLE = 'General';
export const GENERAL_SUBTITLE = 'What your companion always knows. The core is locked; the two About notes grow as it learns, and you can edit or clear them.';
export const CORE_TITLE = 'Locked core';
export const CORE_SUBTITLE = 'The spellbook, its movements and how the Brain and its helpers talk. Nakama writes it from code: no one edits it, not you and not an agent.';
export const LOCKED_BADGE = 'Locked';
export const ABOUT_YOU_TITLE = 'About you';
export const ABOUT_YOU_SUBTITLE = 'What your companion has learned about you, from your own voice. Chat never writes here.';
export const ABOUT_COMPANION_TITLE = 'About companion';
export const ABOUT_COMPANION_SUBTITLE = 'What your companion has learned about itself, from what you say to it. Chat never writes here. Who it is comes from its own package and is locked.';
export const ABOUT_EMPTY = 'Nothing yet. It fills in as you talk with your companion.';
export const MAP_TITLE = 'Pillars map';
export const MAP_SUBTITLE = 'What your companion is told about how the notes are filed. Nakama makes it from the folders.';
/** The Memories card: it took the place of "Where it lives", with its tabs inside it. */
export const MEMORIES_TITLE = 'Memories';
export const MEMORIES_SUBTITLE = 'Everything your companion learns, as plain Markdown in your Nakama folder on this computer, and nowhere else.';
export const OPEN_FOLDER = 'Open folder';
export const EDIT = 'Edit';
export const SAVE = 'Save';
export const CANCEL = 'Cancel';
export const CLEAR = 'Clear';
export const CLEAR_TITLE = 'Clear this note?';
export const clearQuestion = (title: string): string => `Clear what your companion learned in "${title}"? It starts empty again.`;

// The learning loop (2026-11-28).
export const LEARNED_TITLE = 'What I learned';
export const LEARNED_SUBTITLE = 'After a stream your companion reads everything since it last learned and grows these notes. Only what you say or type yourself can change About you.';
export const LEARN_BUTTON = 'Learn from the stream';
export const LEARNING = 'Learning…';
export const LEARNED_EMPTY = 'Nothing learned yet. Press the button, ask your companion or type it in the talk box, or turn it off at the end of a stream.';
export const FORGET = 'Forget';
export const FORGET_TITLE = 'Forget this note?';
export const forgetQuestion = (path: string): string => `Delete the note "${path}" your companion filed? This cannot be undone.`;
export const LEARNED_CORRECT = 'To correct a note, edit About you or About companion above, open the folder, or ask your companion or type it in the talk box.';
