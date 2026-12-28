import {describe,it,expect} from 'vitest';
import {swipeDestination,canStartSwipe} from './view-navigation';
const start={x:240,y:150,at:0};
const end=(x:number,y=150,at=250)=>({x,y,at});
describe('mobile navigation gestures',()=>{
  it('moves left or right through the four primary tabs, without wrapping',()=>{
    expect(swipeDestination('overview',start,end(100))).toBe('income');
    expect(swipeDestination('income',start,end(100))).toBe('expenses');
    expect(swipeDestination('plans',start,end(350))).toBe('expenses');
    expect(swipeDestination('plans',start,end(100))).toBeNull();
    expect(swipeDestination('overview',start,end(350))).toBeNull();
    expect(swipeDestination('history',start,end(100))).toBeNull();
  });
  it('ignores taps, diagonal or mostly vertical scrolling, and slow gestures',()=>{
    expect(swipeDestination('overview',start,end(210))).toBeNull();
    expect(swipeDestination('overview',start,end(110,400))).toBeNull();
    expect(swipeDestination('overview',start,end(110,250))).toBeNull();
    expect(swipeDestination('overview',start,end(100,150,1200))).toBeNull();
  });
  it('does not intercept interactive controls, horizontal scrollers or screen-edge gestures',()=>{
    const main=document.createElement('main');
    main.innerHTML='<div><p>Content</p><input/><button>Save</button><div role="dialog"><p>Dialog</p></div><div style="overflow-x:auto"><p>Chart</p></div></div>';
    const content=main.querySelector('p')!;
    const scroller=main.querySelector('[style]')!;
    Object.defineProperty(scroller,'scrollWidth',{value:500});
    Object.defineProperty(scroller,'clientWidth',{value:200});
    expect(canStartSwipe(content,main,180,360)).toBe(true);
    expect(canStartSwipe(content,main,10,360)).toBe(false);
    expect(canStartSwipe(content,main,352,360)).toBe(false);
    expect(canStartSwipe(main.querySelector('input'),main,180,360)).toBe(false);
    expect(canStartSwipe(main.querySelector('button'),main,180,360)).toBe(false);
    expect(canStartSwipe(main.querySelector('[role="dialog"] p'),main,180,360)).toBe(false);
    expect(canStartSwipe(scroller.querySelector('p'),main,180,360)).toBe(false);
  });
});
