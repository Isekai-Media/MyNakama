import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({state:[] as any[],slot:0,effects:[] as Array<()=>unknown>,get:vi.fn(),save:vi.fn()}));
vi.mock('react', async original => ({...await original<typeof import('react')>(),
  useState:(initial:any)=>{const i=h.slot++;if(!(i in h.state))h.state[i]=initial;return [h.state[i],(v:any)=>{h.state[i]=v;}];},
  useEffect:(fn:()=>unknown)=>{h.effects.push(fn);},useMemo:(fn:()=>unknown)=>fn(),
}));
vi.mock('../../api/settings.ts',()=>({getSettings:h.get,updateSettings:h.save}));



import { StreamerConnections } from './StreamerConnections.tsx';
import { Btn } from '@nakama/kit';
const snapshot=(sb:Record<string,unknown>={})=>({settings:{dataDir:'fixture',host:'localhost',port:3737,
  streamerBot:{url:'ws://localhost:8080/',passwordSet:true,reconnectIntervalMs:5000,botUsernames:[],...sb},
  defaultCooldowns:{perPersonaSeconds:1,perChatterSeconds:1,globalCapPerHour:100},theme:'dark'},
  botUsernames:{configured:[],learned:[]},sbState:'disconnected'});
function elements(node:any):ReactElement<any>[] {return Array.isArray(node)?node.flatMap(elements):node&&typeof node==='object'?[node,...elements(node.props?.children)]:[];}
function page(){h.slot=0;return elements(StreamerConnections());}
beforeEach(async()=>{h.state=[];h.effects=[];h.get.mockResolvedValue(snapshot());h.save.mockReset().mockResolvedValue(snapshot());page();h.effects[0]!();await vi.waitFor(()=>expect(h.state[1]).toBeTruthy());});
afterEach(()=>{vi.restoreAllMocks();});
async function save(){page().find(n=>n.type===Btn&&n.props.children==='Save')!.props.onClick();await vi.waitFor(()=>expect(h.save).toHaveBeenCalledOnce());}
it('starts blank, shows set status, and an unrelated save omits the password',async()=>{
  expect(page().find(n=>n.props.type==='password')!.props.value).toBe('');
  expect(page().some(n=>typeof n.props.hint==='string'&&n.props.hint.includes('A password is set'))).toBe(true);
  expect(page().find(n=>n.props.label==='Send as bot')!.props.checked).toBe(false);
  await save();expect(h.save.mock.calls[0]![0].streamerBot).not.toHaveProperty('password');
});
it('sends only a typed replacement, then clears it from the draft after saving',async()=>{
  page().find(n=>n.props.type==='password')!.props.onChange('fixture-new-password');
  await save();expect(h.save.mock.calls[0]![0].streamerBot.password).toBe('fixture-new-password');
  await vi.waitFor(()=>expect(page().find(n=>n.props.type==='password')!.props.value).toBe(''));
});
it('has a separate explicit removal action, never an empty password write',async()=>{
  page().find(n=>n.props.label==='Remove saved password')!.props.onChange(true);
  await save();expect(h.save.mock.calls[0]![0].streamerBot).toMatchObject({clearPassword:true});
  expect(h.save.mock.calls[0]![0].streamerBot).not.toHaveProperty('password');
});

/** The page as it renders for one daemon password state. */
async function pageFor(sb:Record<string,unknown>){h.state=[];h.effects=[];h.get.mockResolvedValue(snapshot(sb));page();h.effects[0]!();await vi.waitFor(()=>expect(h.state[1]).toBeTruthy());return page();}
const hintOf=(nodes:ReactElement<any>[])=>nodes.find(n=>n.props.type==='password')!.props.hint as string;
const statusLines=(nodes:ReactElement<any>[])=>nodes.filter(n=>n.type==='p'&&n.props.role==='status').map(n=>String(n.props.children));
const NEVER=/encrypt|secure|protect/i;
it.each([
  [{passwordSet:true,authState:'set'},/A password is set/],
  [{passwordSet:false,authState:'none'},/No password is set/],
  [{passwordSet:false,authState:'unreadable'},/saved but unreadable: type it again/],
  [{passwordSet:true,authState:'env'},/NAKAMA_STREAMERBOT_PASSWORD/],
  [{passwordSet:true},/A password is set/],
])('the password hint for %j',async(sb,want)=>{
  const nodes=await pageFor(sb);
  expect(hintOf(nodes)).toMatch(want);expect(hintOf(nodes)).not.toMatch(NEVER);
  expect(statusLines(nodes)).toEqual([]);
});
it.each([
  ['not-moved',/still in settings\.json/],
  ['two-copies',/old copy of your password is still in settings\.json/],
])('one plain line for the unfinished move %s',async(notice,want)=>{
  const lines=statusLines(await pageFor({passwordSet:true,authState:'set',authNotice:notice}));
  expect(lines).toHaveLength(1);expect(lines[0]).toMatch(want);expect(lines[0]).not.toMatch(NEVER);
});
it('an unreadable password can be removed',async()=>{
  expect((await pageFor({passwordSet:false,authState:'unreadable'})).some(n=>n.props.label==='Remove saved password')).toBe(true);
  expect((await pageFor({passwordSet:false,authState:'none'})).some(n=>n.props.label==='Remove saved password')).toBe(false);
});
