export type Strategy='80-20'|'50-30-20'|'70-20-10'|'zero';
export const STRATEGIES:Record<Strategy,{name:string;description:string;savePercent:number|null}>={
 '80-20':{name:'80/20',description:'Usa 80% de ingresos y destina 20% al ahorro.',savePercent:20},
 '50-30-20':{name:'50/30/20',description:'50% necesidades, 30% deseos y 20% ahorro/deuda adicional.',savePercent:20},
 '70-20-10':{name:'70/20/10',description:'70% gastos de vida, 20% ahorro y 10% otras prioridades.',savePercent:20},
 'zero':{name:'Presupuesto base cero',description:'Asigna cada peso a gastos, obligaciones o metas. No tiene un porcentaje fijo.',savePercent:null}
};
export function getFinancialPrefs(){try{const currency=localStorage.getItem('quanta-display-currency')==='USD'?'USD':'DOP';const value=localStorage.getItem('quanta-saving-strategy') as Strategy;return {currency,strategy:STRATEGIES[value]?value:'80-20' as Strategy}}catch{return {currency:'DOP',strategy:'80-20' as Strategy}}}
export function setFinancialPrefs(currency:string,strategy:Strategy){try{localStorage.setItem('quanta-display-currency',currency);localStorage.setItem('quanta-saving-strategy',strategy)}catch{}}
export function preferredCurrencySort(currencies:string[]){const preferred=getFinancialPrefs().currency;return [...currencies].sort((a,b)=>Number(b===preferred)-Number(a===preferred)||a.localeCompare(b))}
