import {describe,it,expect} from 'vitest';
import {resolveCategoryVisual} from './category-visual';
describe('category icon without changing data',()=>{
 it('recognizes previous category identifiers and current Spanish names',()=>{for(const [label,id] of [['Health','health'],['Salud y farmacia','health'],['Electricidad','electricity'],['Entertainment','entertainment'],['Telefonía','phone'],['Vivienda (alquiler)','housing'],['Comidas y ocio','food'],['Eventos musicales','music']])expect(resolveCategoryVisual(label).id).toBe(id)});
 it('does not guess from unknown category identifiers',()=>{expect(resolveCategoryVisual('xYz382s0cdAVFnqEb181').id).toBe('other');expect(resolveCategoryVisual(null,'income').id).toBe('income');expect(resolveCategoryVisual(null,'expense').id).toBe('expense')});
});
