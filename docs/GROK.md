# Grok on Nakama

Contributing code? First read [PROMISES.md](./PROMISES.md): the five behaviours every change must keep.

1. Install the Grok CLI from xAI, version 1.0.60 or newer (`grok --version` tells you). Its installer puts `grok` in `~/.grok/bin`; Nakama finds it there even when it is not on your PATH.
2. Run `grok login` and sign in with your xAI account. Nakama does not ask for an API key.
3. On first run, pick **Grok CLI** at the Brain step, before your egg hatches. You can also choose it in **Settings → More → Brain**. Press **Re-detect** if you installed it while Nakama was open.
4. Choose **Light (Grok 4.7 Build Fast)** or **Quality (Grok 4.7)** and an effort level. Model access depends on your account. CLI default lets Grok choose its default model.
5. Press **Save**. Your running companion switches to Grok at once, with no restart, and the **self-check** runs by itself: two test viewers each get their own answer. It stays silent and posts nothing to chat. Run it again after a Grok update.

Conversation, chat replies and the optional memory analyst use the same Grok transport. The watcher and offline choreographer use local rules and spend no model tokens. The model-backed analyst stays off until you enable it; when enabled, it uses the Light model. Your companion's memories, persona and voice belong to the companion, not to the CLI, so switching brains changes none of them.

Nakama runs Grok in its headless mode (`grok --help` lists the options), one turn per call. Grok's headless mode does not read standard input, so each prompt goes to Grok as a private UTF-8 file in your companion's folder, deleted after the turn. It never passes through a shell or the command line.

The companion is text-only. Nakama gives Grok no tools at all (Grok reports an empty toolset for every turn, and Nakama refuses a turn if it ever reports one), denies every tool family by permission rule, turns off subagents, plan mode, web search and memory, and turns off the Claude and Cursor configuration Grok would otherwise pick up. A `@` in chat is shown to Grok as a look-alike character, so a viewer cannot make Grok attach a file from your computer. Persona arguments cannot override any of this; only the model and effort pass through. Your usual Grok configuration and login remain untouched.

Two things differ from Codex. Grok has no switch that ignores your own `~/.grok/config.toml`, so hooks or MCP servers you added there still load (with no tools, the companion cannot call them). And Grok keeps its own history of each turn under `~/.grok/sessions/`, in a folder named after your companion's folder.

If detection says **Update Grok**, run `grok update` and re-detect. If a turn asks you to sign in, run `grok login`, then save your choice in Settings › Brain again (or restart the persona) and the self-check runs again.
