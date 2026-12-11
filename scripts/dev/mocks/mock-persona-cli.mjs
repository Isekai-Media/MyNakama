#!/usr/bin/env node
/**
 * Mock persona CLI for Phase 5 smoke testing.
 *
 * Reads from stdin one prompt at a time (one prompt = body bytes followed
 * by a separate '\r' — the same paste-detection-aware shape Nakama sends).
 * On each detected submit, emits a 🎤 Reply block echoing the prompt
 * content back. Demonstrates the full pipeline without needing to drive
 * a real LLM CLI through interactive auth.
 */

process.stdout.write('mock persona online — waiting for prompts\n');

let buffer = '';
let idleTimer = null;

/**
 * Flush on either:
 *   (a) an idle gap after data has arrived (the paste-then-submit two-write
 *       pattern produces a small lull between body and \r — once \r lands,
 *       we know the prompt is done),
 *   (b) a chunk that is purely whitespace / control bytes (typically the
 *       standalone \r from the submit write).
 */
function scheduleFlush() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!buffer.trim()) {
      buffer = '';
      return;
    }
    const prompt = buffer.replace(/[\r\n]+/g, ' ').trim();
    buffer = '';
    handlePrompt(prompt);
  }, 50);
}

process.stdin.on('data', (data) => {
  buffer += data.toString();
  scheduleFlush();
});

function handlePrompt(prompt) {
  if (!prompt) return;
  process.stdout.write(`\n[mock] received prompt (${prompt.length} chars)\n`);
  // Emulate the model thinking — give the dispatcher's onBlock subscriber
  // a chance to attach before we emit the block.
  setTimeout(() => {
    const echo = prompt.length > 60 ? prompt.slice(0, 60) + '…' : prompt;
    process.stdout.write(`🎤 Reply: mock echo — "${echo}" 🎤 End\n`);
  }, 100);
}

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
