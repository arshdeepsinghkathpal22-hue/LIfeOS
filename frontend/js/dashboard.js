import {nextReminder,hasReminder} from './action-engine.js';
﻿import {addDays,isOpenTask} from './domain.js';

export function recentCaptures(state) {
 return [...state.captures].sort((a,b)=>String(b.created||'').localeCompare(String(a.created||'')));
}

export function dashboardData(state,today) {
 const open=state.tasks.filter(isOpenTask);
 const ordered=rows=>[...rows].sort((a,b)=>a.due.localeCompare(b.due));
 const upcoming=ordered(open.filter(t=>t.due&&t.due>=today));
 const paymentDrafts=state.payments.filter(p=>!['resolved','cancelled'].includes(p.status));
 return {
  today:open.filter(t=>t.due===today),
  academic:upcoming.filter(t=>['assignment','exam'].includes(t.kind)),
  renewals:upcoming.filter(t=>t.kind==='renewal'),
  recurring:ordered(open.filter(t=>hasReminder(state,'tasks',t)&&(t.repeat>0||t.automation?.recurrence==='monthly')).map(t=>({...t,due:nextReminder(t,today)})).filter(t=>t.due)),
  deadlines:[0,1,2,3,4,5,6].map(n=>addDays(today,n)).map(date=>[date,open.filter(t=>t.due===date).length]),
  paymentDrafts,
  captures:recentCaptures(state),
  events:[...state.events].filter(e=>e.date&&e.date<=today).sort((a,b)=>b.date.localeCompare(a.date))
 };
}
