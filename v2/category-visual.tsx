import React from 'react';
import {ArrowDownLeft,ArrowUpRight,Banknote,Briefcase,Car,CreditCard,Film,GraduationCap,HeartPulse,Home,MonitorSmartphone,Music,Phone,Receipt,ShoppingBag,ShoppingCart,Tag,Utensils,Zap,ShieldCheck,Gift,TrendingUp,Wallet} from 'lucide-react';
const groups=[
 {id:'health',icon:HeartPulse,aliases:['health','salud','salud y farmacia','servicio médico','seguro médico','médico','farmacia','seguro universal','universal']},
 {id:'electricity',icon:Zap,aliases:['utilities','electricidad','energía','luz','cepm','servicios públicos']},
 {id:'entertainment',icon:Film,aliases:['entertainment','leisure','entretenimiento','ocio','salidas','netflix','spotify']},
 {id:'food',icon:Utensils,aliases:['food','comida','alimentación','comidas y ocio','restaurantes','comida fuera']},
 {id:'groceries',icon:ShoppingCart,aliases:['supermercado','supermercado y hogar','mercado']},
 {id:'housing',icon:Home,aliases:['housing','vivienda','vivienda (alquiler)','alquiler','mantenimiento del hogar','casa']},
 {id:'shopping',icon:ShoppingBag,aliases:['shopping','compras personales y hogar','compras en línea y envíos','compras']},
 {id:'transport',icon:Car,aliases:['transportation','transport','transporte','combustible y conveniencia','combustible']},
 {id:'tech',icon:MonitorSmartphone,aliases:['subscriptions','suscripciones','ia','tecnología y suscripciones','openai','anthropic','manus','gemini','google one','google cloud']},
 {id:'phone',icon:Phone,aliases:['telefonía','claro','internet','comunicaciones']},
 {id:'education',icon:GraduationCap,aliases:['education','educación','estudios']},
 {id:'salary',icon:Briefcase,aliases:['salary','salario','sueldo','nómina','freelance','honorarios']},
 {id:'music',icon:Music,aliases:['eventos musicales','música','eventos']},
 {id:'transfer',icon:CreditCard,aliases:['transferencias a terceros','ingresos por transferencias','transferencia','aportes']},
 {id:'cash',icon:Banknote,aliases:['efectivo retirado','retiro de efectivo','efectivo']},
 {id:'insurance',icon:ShieldCheck,aliases:['seguro','seguros']},
 {id:'investment',icon:TrendingUp,aliases:['investments','inversiones']},
 {id:'gift',icon:Gift,aliases:['gifts','regalos']}
] as const;
const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
export function resolveCategoryVisual(category?:string|null,kind?:string|null){
 const name=normalize(category??'');
 const matched=groups.find(g=>g.aliases.some(alias=>normalize(alias)===name));
 if(matched)return {id:matched.id,Icon:matched.icon};
 if(kind==='income')return {id:'income',Icon:ArrowDownLeft};
 if(kind==='withdrawal')return {id:'cash',Icon:Wallet};
 if(!name&&kind==='expense')return {id:'expense',Icon:ArrowUpRight};
 return {id:'other',Icon:Tag};
}
export function CategoryIcon({category,kind}:{category?:string|null;kind?:string|null}){
 const {id,Icon}=resolveCategoryVisual(category,kind);
 return <span className={'qv2-cat-icon cat-'+id} aria-hidden="true" data-category-icon={id}><Icon size={19} strokeWidth={2}/></span>;
}
