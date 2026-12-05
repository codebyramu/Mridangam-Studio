import { describe, expect, it } from 'vitest';
import { addDays, archiveStudent, assignStudentToClasses, attendanceRate, dueForStudent, emptyData, isoDate, occurrencesOn, paidForStudent, pendingForStudent, queueCancellations, reminderTimes, saveClassSchedule, sessionId, whatsappUrl, type ClassTemplate, type Student } from './model';

const student:Student={id:'s1',name:'Student',phone:'',country:'India',bank:1,fee:1000,currency:'INR',frequency:'monthly',joined:'2026-01-01',active:true,notes:''};
const template:ClassTemplate={id:'c1',title:'Lesson',days:[1],start:'18:30',end:'20:00',studentIds:['s1'],active:true};

describe('class and payment records',()=>{
  it('moves a class without counting it on the old date',()=>{const data=emptyData();data.students=[student];data.classes=[template];data.sessions[sessionId('c1','2026-12-07')]={id:sessionId('c1','2026-12-07'),status:'scheduled',attendance:{s1:'present'},newDate:'2026-12-08',newStart:'19:00',newEnd:'20:30'};expect(occurrencesOn(data,'2026-12-07')).toHaveLength(0);expect(occurrencesOn(data,'2026-12-08')[0].start).toBe('19:00');expect(attendanceRate(data,'s1','2026-12-01','2026-12-31')).toEqual({present:1,total:1,percent:100});});
  it('keeps recorded attendance after archiving a class',()=>{const data=emptyData();data.students=[student];data.classes=[{...template,active:false}];data.sessions[sessionId('c1','2026-12-07')]={id:sessionId('c1','2026-12-07'),status:'scheduled',attendance:{s1:'absent'}};expect(occurrencesOn(data,'2026-12-07')).toHaveLength(1);expect(attendanceRate(data,'s1','2026-12-01','2026-12-31').percent).toBe(0);});
  it('keeps old attendance when a revised class starts later',()=>{const data=emptyData();data.students=[student];data.classes=[{...template,active:false,supersededBy:'c2'},{...template,id:'c2',start:'19:00',startsOn:'2026-12-14'}];data.sessions[sessionId('c1','2026-12-07')]={id:sessionId('c1','2026-12-07'),status:'scheduled',attendance:{s1:'present'}};expect(occurrencesOn(data,'2026-12-07').map(o=>o.template.id)).toEqual(['c1']);expect(occurrencesOn(data,'2026-12-14').map(o=>o.template.id)).toEqual(['c2']);});
  it('archives a student without changing old attendance or future classmates',()=>{const data=emptyData();data.students=[student,{...student,id:'s2',name:'Second'}];data.classes=[{...template,studentIds:['s1','s2']}];data.sessions[sessionId('c1','2026-12-07')]={id:sessionId('c1','2026-12-07'),status:'scheduled',attendance:{s1:'present',s2:'present'}};const archived=archiveStudent(data,'s1','2026-12-14');expect(attendanceRate(archived,'s1','2026-12-07','2026-12-07').percent).toBe(100);expect(occurrencesOn(archived,'2026-12-14')[0].template.studentIds).toEqual(['s2']);expect(archived.students[0].active).toBe(false);});
  it('preserves receiving account and currency in the payment ledger',()=>{const data=emptyData();data.students=[student];data.payments=[{id:'p1',studentId:'s1',amount:400,currency:'INR',bank:2,date:'2026-12-05',note:''},{id:'p2',studentId:'s1',amount:100,currency:'USD',bank:3,date:'2026-12-05',note:''}];expect(paidForStudent(data,'s1','2026-12','INR')).toBe(400);expect(pendingForStudent(data,student,'2026-12','2026-12-31')).toBe(600);expect(data.payments[0].bank).toBe(2);});
  it('does not bill cancelled per-class lessons',()=>{const data=emptyData();const perClass={...student,frequency:'per-class' as const,fee:500};data.students=[perClass];data.classes=[template];data.sessions[sessionId('c1','2026-12-07')]={id:sessionId('c1','2026-12-07'),status:'cancelled',attendance:{}};expect(dueForStudent(data,perClass,'2026-12','2026-12-14')).toBe(500);expect(addDays('2026-12-07',7)).toBe('2026-12-14');});
  it('keeps voided payments in history while excluding them from income',()=>{const data=emptyData();data.students=[student];data.payments=[{id:'p1',studentId:'s1',amount:1000,currency:'INR',bank:4,date:'2026-12-05',note:'mistake',voidedAt:'2026-12-06T10:00:00Z',voidReason:'Duplicate entry'}];expect(data.payments).toHaveLength(1);expect(data.payments[0].bank).toBe(4);expect(paidForStudent(data,'s1','2026-12','INR')).toBe(0);});
  it('queues cancellations offline and removes an undone cancellation',()=>{const date=addDays(isoDate(),1),data=emptyData();data.students=[student];data.classes=[{...template,oneOffDate:date,days:[]}];const oldIds=reminderTimes(data).filter(reminder=>reminder.kind!=='fee').map(reminder=>reminder.id);expect(reminderTimes(data).some(reminder=>reminder.kind==='after-class')).toBe(true);expect(oldIds.length).toBeGreaterThan(0);const cancelled=queueCancellations(data,{...data,sessions:{[sessionId('c1',date)]:{id:sessionId('c1',date),status:'cancelled',attendance:{}}}});expect(cancelled.pendingCancellations).toEqual(oldIds);const restored=queueCancellations(cancelled,{...cancelled,sessions:{}});expect(restored.pendingCancellations).toEqual([]);});
  it('notifies from class start every 2 minutes with Reminder 1..X until attendance is taken or No class is clicked',()=>{
    const date=addDays(isoDate(),2),data=emptyData();
    data.students=[student,{...student,id:'s2',name:'Student 2'}];
    data.classes=[{id:'eve',title:'Evening batch',days:[],oneOffDate:date,start:'18:30',end:'20:30',studentIds:['s1','s2'],active:true}];
    const now=new Date(`${date}T18:29:00`).getTime();
    const list=reminderTimes(data,date,1,now).filter(r=>r.kind!=='fee');
    expect(list[0].dueAt).toBe(new Date(`${date}T18:30:00`).getTime());
    expect(list[0].kind).toBe('attendance');
    expect(list[0].step).toBe(1);
    expect(list[1].dueAt-list[0].dueAt).toBe(2*60*1000);
    expect(list[1].step).toBe(2);
    expect(list.at(-1)?.dueAt).toBe(new Date(`${date}T22:30:00`).getTime());
    expect(list.at(-1)?.kind).toBe('after-class');
    expect(list.at(-1)?.step).toBe(121);
    expect(list.at(-1)?.total).toBe(121);
    expect(list).toHaveLength(121);
    // Marking all students present stops all remaining reminders
    const marked={...data,sessions:{[sessionId('eve',date)]:{id:sessionId('eve',date),status:'scheduled' as const,attendance:{s1:'present' as const,s2:'present' as const}}}};
    expect(reminderTimes(marked,date,1,now).filter(r=>r.kind!=='fee')).toHaveLength(0);
    // Partial attendance continues reminders until all active students are marked
    const partial={...data,sessions:{[sessionId('eve',date)]:{id:sessionId('eve',date),status:'scheduled' as const,attendance:{s1:'present' as const}}}};
    expect(reminderTimes(partial,date,1,now).filter(r=>r.kind!=='fee')).toHaveLength(121);
    // Optional after-end mode starts after class ends
    const afterOnly={...data,settings:{...data.settings,reminderStartMode:'after-end' as const,reminderRepeatMinutes:5}};
    const afterList=reminderTimes(afterOnly,date,1,now).filter(r=>r.kind!=='fee');
    expect(afterList[0].dueAt).toBe(new Date(`${date}T20:30:00`).getTime());
    expect(afterList).toHaveLength(25);
  });
  it('migrates future un-attended records when archiving a student or editing classes without creating overlaps',()=>{
    const date='2026-12-14',data=emptyData();
    data.students=[student,{...student,id:'s2',name:'Second'}];
    data.classes=[{...template,studentIds:['s1','s2'],startsOn:'2026-12-01'}];
    data.sessions[sessionId('c1',date)]={id:sessionId('c1',date),status:'cancelled',attendance:{}};
    const archived=archiveStudent(data,'s1',date);
    expect(occurrencesOn(archived,date)).toHaveLength(1);
    expect(occurrencesOn(archived,date)[0].record?.status).toBe('cancelled');
    // Editing a one-off class after partial attendance updates in place without self-conflict
    const oneOff:ClassTemplate={id:'one',title:'Trial',days:[],oneOffDate:'2026-12-20',startsOn:'2026-12-20',start:'17:00',end:'18:00',studentIds:['s1'],active:true};
    const withOneOff={...data,classes:[oneOff],sessions:{[sessionId('one','2026-12-20')]:{id:sessionId('one','2026-12-20'),status:'scheduled' as const,attendance:{s1:'present' as const}}}};
    const edited=saveClassSchedule(withOneOff,oneOff,{...oneOff,id:'ignored',studentIds:['s1','s2'],oneOffDate:'2026-12-21',startsOn:'2026-12-21'},'2026-12-05');
    expect(edited.error).toBeUndefined();
    expect(edited.data?.classes).toHaveLength(1);
    expect(occurrencesOn(edited.data!,'2026-12-20')).toHaveLength(0);
    expect(occurrencesOn(edited.data!,'2026-12-21')[0].record?.attendance.s1).toBe('present');
  });
  it('assigns new students to existing classes from today without touching past history and builds WhatsApp URLs',()=>{
    const data=emptyData();
    data.students=[student,{...student,id:'s2',name:'Second'}];
    data.classes=[{...template,startsOn:'2026-12-01'}];
    const next=assignStudentToClasses(data,'s2',['c1'],'2026-12-07');
    expect(occurrencesOn(next,'2026-12-07')[0].template.studentIds).toEqual(['s1','s2']);
    expect(occurrencesOn(next,'2026-11-30')).toHaveLength(0);
    // Unassigning the sole remaining student archives future occurrences cleanly
    const solo=assignStudentToClasses({...data,classes:[{...template,startsOn:'2026-12-01'}]},'s1',[],'2026-12-14');
    expect(occurrencesOn(solo,'2026-12-14')).toHaveLength(0);
    expect(occurrencesOn(solo,'2026-12-07')).toHaveLength(1);
    expect(whatsappUrl('98765 43210','India','Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(whatsappUrl('+44 7700 900077','United Kingdom')).toBe('https://wa.me/447700900077');
  });
});
