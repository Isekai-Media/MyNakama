# Codex on Nakama

Contributing code? First read [PROMISES.md](./PROMISES.md): the five behaviours every change must keep.

1. Install [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) version 0.154.0 or newer. With Node.js installed, run `npm install -g @openai/codex`.
2. Run `codex login` and sign in with your ChatGPT account. Nakama does not ask for an API key.
3. On first run, pick **Codex CLI** at the Brain step. You can also choose it in **Settings → More → Brain**. Press **Re-detect** if you installed it while Nakama was open.
4. Choose **Light (GPT-5.6 Luna)** or **Quality (GPT-6 Astra)** and an effort level. Model access depends on your account. CLI default lets the isolated Codex invocation choose its default model. Press Save: your running companion switches to Codex at once, with no restart, and the self-check runs by itself.
5. Run the **self-check** in Brain. A passing check confirms that two test viewers received their own answers. It stays silent and posts nothing to chat. Run it again after a Codex update.

Conversation, chat replies and the optional memory analyst use the same Codex transport. The watcher and offline choreographer use local rules and spend no model tokens. The model-backed analyst stays off until you enable it; when enabled, it uses the Light model.

Nakama invokes the installed CLI using [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode). Prompts travel through UTF-8 standard input, never through a shell. Each persona and role owns a separate, bounded conversation history. Only a successfully completed assistant answer reaches speech or chat.

The companion is text-only: Nakama ignores user CLI configuration and rules, disables the code executor, shell, plugins, connectors, browser and image tools, and enforces a read-only sandbox with approvals set to never. Persona arguments cannot override these controls. Your usual Codex configuration and login remain untouched. See the [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

If detection says **Update Codex**, update the CLI and re-detect. If a turn asks you to sign in, run `codex login`, then save your choice in Settings › Brain again (or restart the persona) and the self-check runs again. Grok works the same way: see GROK.md.
