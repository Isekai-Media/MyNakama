import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonaStore } from './store.js';
import { validateConversationConfig } from '../cli/conversationCatalog.js';
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, {recursive:true,force:true}); });
const brain = { provider: 'codex' as const, model:'test-model', effort:'low' };
it('validates create and update before writing while preserving an unavailable saved choice on read', async () => {
  const root=await mkdtemp(join(tmpdir(),'nakama-store-brain-')); dirs.push(root);
  const store=new PersonaStore({personasDir:root,defaults:()=>({cooldowns:{perPersonaSeconds:0,perChatterSeconds:0,globalCapPerHour:20}})});
  let available=true;
  store.setBrainValidator(async b => validateConversationConfig(b,{ defaultConfig:brain,providers:[{id:'codex',label:'Codex',available,
    models:[{model:'test-model',displayName:'Test',defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'}]}]}] }));
  await expect(store.create({name:'Host',brain:{...brain,model:'--settings'}})).rejects.toThrow();
  expect(await store.exists('host')).toBe(false);
  await store.create({name:'Host',brain});
  for(const bad of [{...brain,effort:'low --evil'}, {...brain,model:'unknown'}, {...brain,provider:'claude'}]) {
    await expect(store.update('host',{brain:bad as typeof brain})).rejects.toThrow();
    expect((await store.read('host')).brain).toEqual(brain);
  }
  available=false;
  expect((await store.read('host')).brain).toEqual(brain);
});
