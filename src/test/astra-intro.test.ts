import { describe, expect, it, vi } from 'vitest';
import { createAstraPreferences } from '@/lib/astra-preferences';
import { createAstraIntro, INTRO_METADATA_KEY } from '@/lib/astra-intro';

const NOW = Date.UTC(2026,11,25,12);
const iso = (at: number) => new Date(at).toISOString();
const device = () => { const data = new Map<string,string>(); return { getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);} }; };
const identity = (id:string, at?:number) => ({id,user_metadata:at===undefined?{}:{[INTRO_METADATA_KEY]:iso(at)}});
const response = (user:unknown) => new Response(JSON.stringify(user),{status:200,headers:{'Content-Type':'application/json'}});
function fixture(id:string, preferences=createAstraPreferences(id,device()), fetcher=vi.fn<typeof fetch>(), extra: Partial<Parameters<typeof createAstraIntro>[0]>={}) {
  const history = createAstraIntro({userId:id,preferences,session:async()=>({userId:id,token:'fixture-token-'+id}),url:'https://auth.fixture.invalid',publishableKey:'fixture-publishable',active:()=>true,fetcher,now:()=>NOW,...extra});
  return {history,preferences,fetcher};
}

describe('Marcador de primeira apresentação vinculada à conta',()=>{
  it('marca ao abrir e salva somente a chave própria; nova instalação da mesma conta não reabre a apresentação',async()=>{
    let saved:number|undefined;
    const fake=vi.fn<typeof fetch>(async (_url,init)=>{
      if(init?.method==='PUT') {
        const body=JSON.parse(String(init.body));
        expect(body).toEqual({data:{[INTRO_METADATA_KEY]:iso(NOW)}});
        saved=Date.parse(body.data[INTRO_METADATA_KEY]);
      }
      expect(init?.headers).toMatchObject({Authorization:'Bearer fixture-token-a'});
      return response(identity('a',saved));
    });
    const a=fixture('a',createAstraPreferences('a',device()),fake);
    await a.history.initialize();expect(a.preferences.get('astra-onboarded')).toBeNull();
    a.history.remember(NOW);await a.history.sync();
    expect(a.preferences.get('astra-onboarded')).toBe('1');
    expect(saved).toBe(NOW);
    const reinstall=fixture('a',createAstraPreferences('a',device()),fake);
    await reinstall.history.initialize();
    expect(reinstall.preferences.get('astra-onboarded')).toBe('1');
    expect(reinstall.preferences.get('astra-intro-started')).toBe(String(NOW));
    const b=fixture('b',createAstraPreferences('b',device()),vi.fn<typeof fetch>(async()=>response(identity('b'))));
    await b.history.initialize();expect(b.preferences.get('astra-onboarded')).toBeNull();
  });

  it('usa o marcador conhecido sem chamada inicial e mantém o menor horário após restaurar backup ou rever apresentação',async()=>{
    const prefs=createAstraPreferences('a',device());
    prefs.applyPortable({'astra-onboarded':'1','astra-intro-started':String(NOW-1000)});
    const fake=vi.fn<typeof fetch>(async()=>response(identity('a',NOW-4000)));
    const a=fixture('a',prefs,fake);
    await a.history.initialize();expect(fake).not.toHaveBeenCalled();
    await a.history.sync();
    expect(prefs.get('astra-intro-started')).toBe(String(NOW-4000));
    expect(fake.mock.calls.some(([,init])=>init?.method==='PUT')).toBe(false);
    prefs.applyPortable({'astra-onboarded':'0','astra-intro-started':String(NOW)});
    a.history.reconcile();a.history.remember(NOW);
    expect(prefs.get('astra-intro-started')).toBe(String(NOW-4000));
    expect(prefs.get('astra-onboarded')).toBe('1');
  });

  it('não consulta nem altera B se a sessão mudou; falha offline mantém o marcador local e pode repetir a tentativa de sincronização',async()=>{
    const prefs=createAstraPreferences('a',device());
    const different=vi.fn<typeof fetch>();
    const a=fixture('a',prefs,different,{session:async()=>({userId:'b',token:'fixture-b'})});
    await a.history.initialize();a.history.remember(NOW);await a.history.sync();
    expect(different).not.toHaveBeenCalled();expect(prefs.get('astra-onboarded')).toBe('1');
    let offline=true;
    const fake=vi.fn<typeof fetch>(async (_url,init)=>{
      if (offline) throw Error('offline');
      if(init?.method==='PUT')return response(identity('a',NOW));
      return response(identity('a'));
    });
    const retry=fixture('a',prefs,fake);
    await retry.history.sync();expect(prefs.get('astra-onboarded')).toBe('1');offline=false;
    await retry.history.sync();expect(fake.mock.calls.some(([,init])=>init?.method==='PUT')).toBe(true);
    expect(prefs.get('astra-intro-started')).toBe(String(NOW));
  });

  it('não escreve se a resposta do Auth pertencer a outra conta ou se a conta for encerrada durante a consulta',async()=>{
    const prefs=createAstraPreferences('a',device());
    const wrong=vi.fn<typeof fetch>(async()=>response(identity('b')));
    const a=fixture('a',prefs,wrong);a.history.remember(NOW);await a.history.sync();
    expect(wrong.mock.calls.every(([,init])=>init?.method==='GET')).toBe(true);
    let active=true;
    const switching=vi.fn<typeof fetch>(async()=>{active=false;return response(identity('a'));});
    const b=fixture('a',prefs,switching,{active:()=>active});await b.history.sync();
    expect(switching.mock.calls.every(([,init])=>init?.method==='GET')).toBe(true);
  });
});
