import { describe, expect, it } from 'vitest';
import { type Movement, money, totalsByCurrency, monthInSantoDomingo, monthlyTrend, validMinor, parseMinor, budgetUsed } from './model';
const tx=(id:string,kind:string,amount_minor:number,currency:string,occurred_on='2026-01-02'):Movement=>({id,kind,amount_minor,currency,occurred_on,description:'Test'});
describe('QUANTA financial model',()=>{
  it('keeps DOP and USD independent and excludes internal transfers',()=>{
    expect(totalsByCurrency([tx('1','income',150000,'DOP'),tx('2','expense',25001,'DOP'),tx('3','expense',2000,'USD'),tx('4','transfer',999999,'DOP')])).toEqual({DOP:{income:150000,outflow:25001,count:2},USD:{income:0,outflow:2000,count:1}});
  });
  it('treats cash withdrawals as outflow and does not double count other types',()=>{
    expect(totalsByCurrency([tx('1','withdrawal',500000,'DOP'),tx('2','transfer',500000,'DOP')]).DOP.outflow).toBe(500000);
  });
  it('does not invent data for missing months',()=>{
    const trend=monthlyTrend([tx('1','income',200,'DOP','2026-01-01'),tx('2','expense',300,'DOP','2026-04-01'),tx('3','expense',99,'USD','2026-02-01')],'DOP');
    expect(trend).toEqual([{month:'2026-01',income:2,expense:0,count:1},{month:'2026-04',income:0,expense:3,count:1}]);
  });
  it('computes the current month in Santo Domingo',()=>expect(monthInSantoDomingo(new Date('2027-01-01T02:30:00Z'))).toBe('2026-12'));
  it('rejects fractional, invalid or unrepresentable cents',()=>{for(const v of [-1,1.2,NaN,'1.8',Number.MAX_SAFE_INTEGER+1,null])expect(()=>validMinor(v)).toThrow();expect(validMinor('12345')).toBe(12345);});
  it('parses decimal money exactly and refuses ambiguous amounts',()=>{expect(parseMinor('235.07')).toBe(23507);expect(parseMinor('0,05')).toBe(5);expect(parseMinor('-1.29',true)).toBe(-129);expect(parseMinor('1,000.00')).toBe(100000);});
  it('keeps budgets scoped to currency, category and period',()=>{const b={id:'b',owner_id:'u',name:'Hogar',category:'Casa',currency:'DOP',period:'monthly' as const,limit_minor:5000,archived:false};expect(budgetUsed(b,[{...tx('1','expense',300,'DOP','2026-12-03'),category:'Casa'},{...tx('2','expense',300,'USD','2026-12-03'),category:'Casa'},{...tx('3','expense',300,'DOP','2026-11-03'),category:'Casa'}],'2026-12')).toBe(300);});
  it('supports signed net flow display and preserves null meaning unknown',()=>{expect(money(null,'DOP')).toBe('—');expect(money(-12345,'DOP')).toContain('123');});
});
describe('Importes con separadores',()=>{
  it.each([['1,500.00',150000],['1,500',150000],['12,345,678.90',1234567890],['0,05',5],['1,50',150],['1,000.00',100000]])('convierte %s a centavos', (input,expected)=>expect(parseMinor(input)).toBe(expected));
  it.each(['1.500','1.500,00','1,50,000','0,500','12,000.001','90071992547409.92'])('rechaza %s',input=>expect(()=>parseMinor(input)).toThrow());
});
