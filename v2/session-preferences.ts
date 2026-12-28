const PREFERENCE='quanta-v2-remember';
const EMAIL='quanta-v2-email';
export function remembersSession():boolean{try{return localStorage.getItem(PREFERENCE)==='yes'}catch{return false}}
export function rememberedEmail():string{try{return remembersSession()?localStorage.getItem(EMAIL)??'':''}catch{return ''}}
export function setSessionPreference(remember:boolean,email:string){
 try{
  if(remember){localStorage.setItem(PREFERENCE,'yes');localStorage.setItem(EMAIL,email)}
  else{localStorage.removeItem(PREFERENCE);localStorage.removeItem(EMAIL);localStorage.removeItem('quanta-v2-auth')}
 }catch{/* storage may be disabled by browser; fall back to tab session */}
}
/** Supabase stores a revocable session, never the submitted password. */
export const quantaSessionStorage={
 getItem(key:string):string|null{try{if(remembersSession())return localStorage.getItem(key)??sessionStorage.getItem(key);return sessionStorage.getItem(key)}catch{return null}},
 setItem(key:string,value:string){try{if(remembersSession()){localStorage.setItem(key,value);sessionStorage.removeItem(key)}else{sessionStorage.setItem(key,value);localStorage.removeItem(key)}}catch{try{sessionStorage.setItem(key,value)}catch{}}},
 removeItem(key:string){try{sessionStorage.removeItem(key)}catch{}try{localStorage.removeItem(key)}catch{}}
};
