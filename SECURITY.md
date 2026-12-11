# Security

> **Draft.** This page is a draft, waiting for the maintainer's read before it is public.

Nakama runs on your PC, drives an AI command-line tool you are signed in to, and (for
streamers) reads chat written by strangers. A security problem in it could let someone
else see or change things on your PC, your stream or your accounts. So security problems
are handled privately.

## Please do not open a public issue

**A security problem is never reported as a public GitHub issue**, a discussion, or a
comment. A public report shows everyone how to use the problem before it is fixed.

## How to report one

Use GitHub's private vulnerability reporting for this repository:

1. Open this repository on GitHub and go to the **Security** tab.
2. Click **Report a vulnerability**.
3. Fill in the form. Only the maintainers can see it.

GitHub's own guide: [Privately reporting a security vulnerability](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

## What to include

- What the problem is, and what someone could do with it.
- The steps to make it happen, as short as you can make them.
- Nakama's version (Settings › About and privacy) and your Windows version.
- Which brain CLI you use (Claude Code, Codex or Grok), and whether streamer mode is on.
- If it helps, a bug report file: Settings › About and privacy › **Save a bug report**,
  and answer **Yes, it is a security problem**. Read the file before you attach it: it may
  hold what you said to your companion and what it said back. Nakama never sends it
  anywhere; you attach it to the private report yourself.

Please give the maintainers a fair chance to fix the problem before you talk about it in
public.

## What counts

Some examples of what we want to hear about privately:

- Chat, an alert, a web page, a file or another program making the companion or its brain
  do something you did not ask for.
- Another program on your PC, or something on your network, reaching Nakama's local
  service or its connected-agent door without your approval.
- A secret (a password or a pairing code) or your conversation text ending up somewhere
  it should not, such as a log, a bug report file or a network request.
- The voice install fetching anything other than its fixed, checksum-checked files.

An ordinary bug, a crash or a wrong answer is not a security problem: report it as a
normal issue, as the [README](./README.md#something-wrong) says.

## Supported versions

Only the newest release gets security fixes.
