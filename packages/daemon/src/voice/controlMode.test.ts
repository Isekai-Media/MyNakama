import { expect, it, vi } from 'vitest';
import { VoiceService } from './service.js';
import { AvatarHub } from '../avatar/hub.js';
import { AvatarChannel } from '../avatar/avatarChannel.js';
import { EventBus } from '../core/eventBus.js';
import type { PublishedVoiceLibrary } from './library.js';

it('muted lines publish text immediately without a FIFO timer or a spoken receipt', () => {
  const bus=new EventBus(),hub=new AvatarHub({bus}),spoken:unknown[]=[],text:unknown[]=[],wire:any[]=[];
  bus.subscribe(e=>{if(e.type==='spoken.utterance')spoken.push(e);});
  const channel=new AvatarChannel({send:c=>hub.broadcast(c)});hub.attachChannel(channel);
  hub.addClient(m=>wire.push(JSON.parse(m)),'listen');hub.subscribeSilentReplies(r=>text.push(r));
  try {
    hub.setVoiceMode('muted');
    for(let i=0;i<20;i++)hub.send({v:1,cmd:'say',text:`Reply ${i}`},{personaId:'proof',source:'chat'});
    expect(text).toHaveLength(20);expect(hub.sayBusy()).toEqual({speaking:false,queued:0});
    expect(wire.filter(c=>c.cmd==='say').every(c=>c.audioOwner===false)).toBe(true);
    expect(spoken).toEqual([]);
  } finally {channel.dispose();}
});
it('mute preserves current and queued replies as text once, then ignores stale receipts', () => {
  const hub=new AvatarHub({bus:new EventBus()}),text:any[]=[],channel=new AvatarChannel({send:c=>hub.broadcast(c)});
  hub.attachChannel(channel);hub.subscribeSilentReplies(r=>text.push(r));
  const conn=hub.addClient(()=>{},'listen');
  try {
    for(const line of ['Current','Queued'])hub.send({v:1,cmd:'say',text:line},{personaId:'proof',source:'chat'});
    hub.setVoiceMode('muted');hub.setVoiceMode('off');
    expect(text.map(r=>r.text)).toEqual(['Current','Queued']);
    hub.onTelemetry(JSON.stringify({v:1,evt:'sayDone',id:text[0].replyId}),conn);
    expect(hub.sayBusy()).toEqual({speaking:false,queued:0,lastEndedAt:expect.any(Number)});
  }finally{channel.dispose();}
});
it('mute never resurrects a cut line, a shed queued reply, or a timed-out completed line', () => {
  const hub=new AvatarHub({bus:new EventBus()}),text:any[]=[],timers:Array<()=>void>=[];
  const channel=new AvatarChannel({send:c=>hub.broadcast(c),setTimer:fn=>{timers.push(fn);return 0 as never;},clearTimer:()=>{}});
  hub.attachChannel(channel);hub.subscribeSilentReplies(r=>text.push(r));hub.addClient(()=>{},'listen');
  try {
    for(let i=0;i<7;i++)hub.send({v:1,cmd:'say',text:`Line ${i}`},{personaId:'proof',source:'chat'});
    hub.setAudioOutput('both'); // Line 0 cut, 1 and 2 were shed by the four-item FIFO.
    hub.setVoiceMode('muted');
    expect(text.map(r=>r.text)).toEqual(['Line 3','Line 4','Line 5','Line 6']);
    hub.setVoiceMode('on');
    hub.send({v:1,cmd:'say',text:'Timed out'},{personaId:'proof',source:'chat'});
    timers.at(-1)!();hub.setVoiceMode('muted');
    expect(text).toHaveLength(4);
  }finally{channel.dispose();}
});
it('mute blocks synthesis at service admission; off retires both workers and Start allows a fresh one', async () => {
  const workers:any[]=[];
  const service=new VoiceService(async()=>({voices:[]} as unknown as PublishedVoiceLibrary),()=>{
    const w={request:vi.fn(async()=>({})),stop:vi.fn(async()=>{})};workers.push(w);return w;
  });
  const owner=service.open();await service.warm(owner,'pocket');await service.warm(owner,'nemotron');
  await service.setMode('muted');
  await expect(service.synth(owner,'Muted','anything',()=>{})).rejects.toThrow('muted');
  expect(workers).toHaveLength(2);
  await service.setMode('off');
  expect(workers.every(w=>w.stop.mock.calls.length>0)).toBe(true);
  expect(()=>service.open()).toThrow('off');
  await expect(service.warm(owner,'nemotron')).rejects.toThrow();
  await service.setMode('on');await service.warm(service.open(),'pocket');expect(workers).toHaveLength(3);
  await service.stop();
});
it('off fences a delayed discovery and queued work before a worker can be created', async () => {
  let discovered!: (value: PublishedVoiceLibrary) => void;
  const factory=vi.fn(),service=new VoiceService(()=>new Promise(resolve=>{discovered=resolve;}),factory);
  const owner=service.open(),first=service.warm(owner,'pocket').catch(String),second=service.warm(owner,'pocket').catch(String);
  await vi.waitFor(()=>expect(discovered).toBeTypeOf('function'));
  const off=service.setMode('off');await Promise.resolve();
  discovered({voices:[]} as unknown as PublishedVoiceLibrary);await off;await Promise.all([first,second]);
  expect(factory).not.toHaveBeenCalled();await service.stop();
});
it('a Start ordered during retirement waits for process exit before new admission', async () => {
  let exited!: ()=>void;
  const worker={request:vi.fn(async()=>({})),stop:vi.fn(()=>new Promise<void>(resolve=>{exited=resolve;}))};
  const service=new VoiceService(async()=>({voices:[]} as unknown as PublishedVoiceLibrary),()=>worker);
  await service.warm(service.open(),'pocket');const off=service.setMode('off');
  await vi.waitFor(()=>expect(exited).toBeTypeOf('function'));
  const on=service.setMode('on');expect(()=>service.open()).toThrow('off');
  exited();await off;await on;expect(service.open()).toBeTypeOf('string');
  worker.stop.mockImplementation(async()=>{});await service.stop();
});
