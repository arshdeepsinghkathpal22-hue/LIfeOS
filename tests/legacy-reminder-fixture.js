// Emulate workspaces carrying reminder cursors saved before the server notification feed.
import {appendHistory,reminderEntries} from '../frontend/js/action-engine.js';

export function advanceLegacyCursor(state,today,time,at){
 const entries=reminderEntries(state,today,time,{unseen:true});
 for(const {record,slot} of entries){
  record.reminderCursor=slot;
  record.lastNotified=today;
  appendHistory(record,'Reminder shown',at,slot);
 }
 return entries;
}
