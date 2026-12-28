import {beforeEach,describe,it,expect} from 'vitest';
import {quantaSessionStorage,rememberedEmail,setSessionPreference} from './session-preferences';
describe('explicit session persistence',()=>{
 beforeEach(()=>{localStorage.clear();sessionStorage.clear()});
 it('defaults to session storage only',()=>{quantaSessionStorage.setItem('quanta-v2-auth','session-token');expect(sessionStorage.getItem('quanta-v2-auth')).toBe('session-token');expect(localStorage.getItem('quanta-v2-auth')).toBeNull()});
 it('remembers email and session only with opt-in, clears both session stores on sign-out',()=>{setSessionPreference(true,'test@example.test');quantaSessionStorage.setItem('quanta-v2-auth','session-token');expect(rememberedEmail()).toBe('test@example.test');expect(localStorage.getItem('quanta-v2-auth')).toBe('session-token');expect(sessionStorage.getItem('quanta-v2-auth')).toBeNull();quantaSessionStorage.removeItem('quanta-v2-auth');expect(quantaSessionStorage.getItem('quanta-v2-auth')).toBeNull();setSessionPreference(false,'test@example.test');expect(rememberedEmail()).toBe('')});
});
