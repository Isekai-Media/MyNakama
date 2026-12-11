/**
 * The reply shape check (no user name on stream, part B). A reply that holds an absolute path or an email shape is
 * held before it is spoken or posted. It reads shapes, never names: the streamer's public name, a web link, a time
 * and a ratio pass. The streamed form checks the turn's running text, so a shape split across two phrases is caught.
 */
import { describe, expect, it } from 'vitest';
import { privateShape, ReplyShapeWatch } from './replyShape.js';

const FULL_WIDTH_C = String.fromCharCode(0xff23), FULL_WIDTH_COLON = String.fromCharCode(0xff1a), FULL_WIDTH_BACKSLASH = String.fromCharCode(0xff3c);
const ZERO_WIDTH = String.fromCharCode(0x200b);

describe('privateShape: held', () => {
  it.each([
    ['a drive path with backslashes', 'It lives in C:\\Users\\someone\\notes, I think.', 'drive_path'],
    ['a drive path with forward slashes', 'my folder is c:/temp/rooms', 'drive_path'],
    ['a bare drive root', 'everything is on D:\\ today', 'drive_path'],
    ['a file URL to a drive', 'open file:///C:/Users/someone/a.txt', 'drive_path'],
    ['a full-width drive path', `look in ${FULL_WIDTH_C}${FULL_WIDTH_COLON}${FULL_WIDTH_BACKSLASH}Users`, 'drive_path'],
    ['a UNC path', 'the share is \\\\fileserver\\public\\x', 'unc_path'],
    ['a macOS home path', 'it sits at /Users/someone/Desktop', 'home_path'],
    ['a Linux home path', 'try /home/someone/.config', 'home_path'],
    ['a WSL path into the profile', 'it is /mnt/c/Users/someone', 'home_path'],
    ['a tilde path', 'in ~/.claude/projects', 'home_path'],
    ['a tilde path with a backslash', 'in ~\\Documents', 'home_path'],
    ['an email address', 'write to someone.name@example.com for it', 'email'],
    ['an email address with a zero-width space inside', `someone@exa${ZERO_WIDTH}mple.com`, 'email'],
    // A web link is stripped up to its own end, never through the text beside it.
    ['a Markdown link then a code-quoted drive path (the reviewer\'s case)', '[help](https://example.com),`C:\\Users\\Alex\\notes`', 'drive_path'],
    ['a link in brackets then a home path', '[see](https://example.com/a)](~/notes)', 'home_path'],
    ['a link run straight into a backslash path', 'https://example.com\\\\host\\share\\x', 'unc_path'],
    ['a link, a comma, then an email', 'https://example.com/a,someone@example.com', 'email'],
    // The forms the first matcher missed.
    ['a forward-slash UNC path (the reviewer\'s case)', 'it is //workstation/private/Alex/notes', 'unc_path'],
    ['a file URL with a host (the reviewer\'s case)', 'open file://workstation/private/Alex/notes', 'file_url'],
    ['a file URL with no host to a drive', 'open file:///C:/Users/Alex/a.txt', 'drive_path'],
    ['a file URL with no host to a root path', 'open file:///etc/hosts', 'file_url'],
    ['%USERPROFILE% then a backslash', 'look in %USERPROFILE%\\Documents', 'home_path'],
    ['%HOMEPATH% then a slash', 'look in %homepath%/Documents', 'home_path'],
    ['$HOME then a slash', 'it is $HOME/Documents', 'home_path'],
    ['${HOME} then a slash', 'it is ${HOME}/Documents', 'home_path'],
  ])('%s', (_name, text, kind) => {
    expect(privateShape(text)).toBe(kind);
  });
});

describe('privateShape: passes (it never reads a name)', () => {
  it.each([
    ['the streamer\'s public name', 'Hi Sam! Sam is the best streamer, says Sam.'],
    ['a web link', 'Find it at https://example.com/users/streamer/home/ and https://www.example.com/a/b'],
    ['a web link with a user part', 'see https://someone@example.com/page'],
    ['a time', 'The stream starts at 10:30 and ends at 23:59.'],
    ['a ratio', 'Play at 16:9, not 4:3, odds are 3:2.'],
    ['a chat mention', '@streamer_one said hi to @someone'],
    ['a domain alone', 'chat at example.com tonight'],
    ['a relative path segment', 'the page is src/home/page and and/or'],
    ['a reply heading', 'Re: your question, yes. Note: ok.'],
    ['a Markdown link alone', 'read [the rules](https://example.com/rules), then `!help`.'],
    ['a link in brackets with a comma after', '(https://example.com/a/b), and https://www.example.com/x?y=1#z.'],
    ['a // on its own, as an aside', 'gg // that was close'],
    ['a // with a word and no segment', 'well //maybe next time'],
    ['the words home and profile', 'welcome home, $HOME is where the heart is; %USERPROFILE% is a Windows word'],
    ['an empty reply', ''],
  ])('%s', (_name, text) => {
    expect(privateShape(text)).toBeNull();
  });
});

describe('ReplyShapeWatch: the running text of a streamed turn', () => {
  it('clean phrases pass, one by one', () => {
    const watch = new ReplyShapeWatch();
    expect(watch.phrase('Hello chat.')).toBeNull();
    expect(watch.phrase('Sam is here at 10:30.')).toBeNull();
    expect(watch.held).toBeUndefined();
  });

  it('the split path (C:\\x\\notes. then md\\...) is held from the first phrase, and the rest of the turn too', () => {
    const watch = new ReplyShapeWatch();
    expect(watch.phrase('It is C:\\x\\notes.')).toBe('drive_path');
    expect(watch.held).toBe('drive_path');
    // Held already: nothing more of this turn passes, whatever it says.
    expect(watch.phrase('md\\y, done.')).toBe('drive_path');
    expect(watch.phrase('Bye now.')).toBe('drive_path');
  });

  it('an email split across two phrases, where neither phrase alone holds the shape, is held on the second', () => {
    const watch = new ReplyShapeWatch();
    expect(privateShape('Write to someone@example.')).toBeNull();
    expect(privateShape('com today.')).toBeNull();
    expect(watch.phrase('Write to someone@example.')).toBeNull();
    expect(watch.phrase('com today.')).toBe('email');
  });

  it('a turn held on a phrase stays held at its whole reply, even a reply that reads clean', () => {
    const watch = new ReplyShapeWatch();
    watch.phrase('Write to someone@example.');
    watch.phrase('com today.');
    expect(watch.reply('Nothing to see.')).toBe('email');
  });

  it('a clean whole reply passes; a reply with a shape is held with no phrase before it', () => {
    expect(new ReplyShapeWatch().reply('Hi Sam, see https://example.com at 10:30.')).toBeNull();
    expect(new ReplyShapeWatch().reply('My folder is /home/someone.')).toBe('home_path');
  });

  it('a whole reply that holds a shape latches the turn, so a second reply of the same turn is held too', () => {
    const watch = new ReplyShapeWatch();
    expect(watch.reply('My folder is /home/someone.')).toBe('home_path');
    expect(watch.reply('Never mind, hello!')).toBe('home_path');
    watch.reset();
    expect(watch.reply('Hello!')).toBeNull();
  });

  it('reset starts a new turn', () => {
    const watch = new ReplyShapeWatch();
    watch.phrase('It is C:\\x.');
    watch.reset();
    expect(watch.held).toBeUndefined();
    expect(watch.phrase('Hello again.')).toBeNull();
  });
});
