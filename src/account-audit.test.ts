import { describe, expect, it } from 'vitest';
import {
  accountName, addDays, amount, archiveStudent, bankForMonth, creditForAccount, creditForStudent,
  dueForStudent, emptyData, feeForMonth, occurrenceConflict, occurrencesOn, paidForStudent,
  pendingForAccount, pendingForStudent, receivedForAccount, scheduleConflict, sessionId,
  scheduleOverlapsOn, updateStudent, validMoney, type Bank, type ClassTemplate, type Payment, type Student,
} from './model';

const student=(id:string,bank:Bank,fee:number,currency='INR'):Student=>({
  id,name:`Student ${id}`,phone:'',country:'India',bank,fee,currency,
  frequency:'monthly',joined:'2026-01-01',active:true,notes:'',
});
const payment=(id:string,studentId:string,bank:Bank,amount:number,date='2026-12-05',currency='INR',billingMonth?:string):Payment=>({id,studentId,bank,amount,date,currency,billingMonth,note:''});
const lesson=(id:string,date:string,start:string,end:string):ClassTemplate=>({id,title:id,days:[],oneOffDate:date,startsOn:date,start,end,studentIds:['s1'],active:true});

describe('five account calculation audit',()=>{
  it('assigns each received payment to exactly one receiving account and excludes voided entries',()=>{
    const data=emptyData();data.students=[student('s1',1,100),student('s2',2,200),student('s3',3,300),student('s4',4,400),student('s5',5,500)];
    data.payments=[payment('p1','s1',1,10.10),payment('p2','s2',2,20.20),payment('p3','s3',3,30.30),payment('p4','s4',4,40.40),payment('p5','s5',5,50.50),{...payment('void','s1',1,900),voidedAt:'2026-12-06T00:00:00Z',voidReason:'duplicate'}];
    expect(([1,2,3,4,5] as Bank[]).map(bank=>receivedForAccount(data,bank,'2026-12','INR'))).toEqual([10.1,20.2,30.3,40.4,50.5]);
    expect(([1,2,3,4,5] as Bank[]).reduce((sum,bank)=>sum+receivedForAccount(data,bank,'2026-12','INR'),0)).toBeCloseTo(151.5);
    expect(receivedForAccount(data,1,'2026-11','INR')).toBe(0);
  });
  it('keeps payment date, receiving bank, fee month, and assigned bank separate',()=>{
    const data=emptyData();const old=student('s1',1,1000);const updated=updateStudent(old,{...old,bank:2,fee:1500,currency:'USD'},'2027-01');data.students=[updated];
    data.payments=[payment('advance','s1',5,500,'2026-12-28','USD','2027-01')];
    expect(feeForMonth(updated,'2026-12')).toMatchObject({fee:1000,currency:'INR'});
    expect(feeForMonth(updated,'2027-01')).toMatchObject({fee:1500,currency:'USD'});
    expect(bankForMonth(updated,'2026-12')).toBe(1);expect(bankForMonth(updated,'2027-01')).toBe(2);
    expect(receivedForAccount(data,5,'2026-12','USD')).toBe(500);
    expect(paidForStudent(data,'s1','2026-12','USD')).toBe(0);
    expect(paidForStudent(data,'s1','2027-01','USD')).toBe(500);
    expect(pendingForAccount(data,1,'2026-12','INR','2026-12-31')).toBe(1000);
    expect(pendingForAccount(data,2,'2027-01','USD','2027-01-31')).toBe(1000);
    expect(pendingForAccount(data,5,'2027-01','USD','2027-01-31')).toBe(0);
  });
  it('uses cents for decimal payments, partial balances and visible credits',()=>{
    const data=emptyData(),s=student('s1',1,0.7);data.students=[s];data.payments=[payment('a','s1',1,0.1),payment('b','s1',1,0.2)];
    expect(paidForStudent(data,'s1','2026-12','INR')).toBe(0.3);
    expect(pendingForStudent(data,s,'2026-12','2026-12-31')).toBe(0.4);
    data.payments.push(payment('c','s1',1,0.6));
    expect(pendingForStudent(data,s,'2026-12','2026-12-31')).toBe(0);
    expect(creditForStudent(data,s,'2026-12','2026-12-31')).toBe(0.2);
    expect(creditForAccount(data,1,'2026-12','INR','2026-12-31')).toBe(0.2);
    expect(amount(1000.5,'INR')).toContain('1,000.50');
    expect(validMoney(0.001)).toBe(false);expect(validMoney(0.01)).toBe(true);
  });
  it('preserves monthly and per-class historical due amounts after changes and archiving',()=>{
    const data=emptyData();const old={...student('s1',1,10),frequency:'per-class' as const,joined:'2026-12-09'};
    const updated=updateStudent(old,{...old,fee:20},'2027-01');data.students=[updated];
    data.classes=[{id:'weekly',title:'Weekly',days:[1],start:'10:00',end:'11:00',studentIds:['s1'],active:true,startsOn:'2026-12-01'}];
    expect(dueForStudent(data,updated,'2026-12','2026-12-31')).toBe(30); // Dec 14, 21, 28; not Dec 7 before joining
    expect(dueForStudent(data,updated,'2027-01','2027-01-31')).toBe(80); // four Mondays at new fee
    const archived=archiveStudent(data,'s1','2027-02-01');
    expect(dueForStudent(archived,archived.students[0],'2026-12','2026-12-31')).toBe(30);
    expect(dueForStudent(archived,archived.students[0],'2027-01','2027-01-31')).toBe(80);
    expect(dueForStudent(archived,archived.students[0],'2027-02','2027-02-28')).toBe(0);
  });
  it('does not bill inactive months when an archived student returns',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];
    const archived=archiveStudent(data,'s1','2027-01-01');
    expect(dueForStudent(archived,archived.students[0],'2027-01','2027-01-31')).toBe(0);
    const returned=updateStudent(archived.students[0],{...archived.students[0],active:true},'2027-03','2027-03-01');
    const next={...archived,students:[returned]};
    expect(dueForStudent(next,returned,'2027-01','2027-01-31')).toBe(0);
    expect(dueForStudent(next,returned,'2027-02','2027-02-28')).toBe(0);
    expect(dueForStudent(next,returned,'2027-03','2027-03-31')).toBe(100);
  });
  it('retains unmarked past lessons after a schedule replacement without duplicating future lessons',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];
    data.classes=[{id:'old',title:'Old',days:[1],start:'10:00',end:'11:00',studentIds:['s1'],active:false,endsBefore:'2026-12-14',supersededBy:'new'},
      {id:'new',title:'New',days:[1],start:'11:00',end:'12:00',studentIds:['s1'],active:true,startsOn:'2026-12-14'}];
    expect(occurrencesOn(data,'2026-12-07').map(o=>o.template.id)).toEqual(['old']);
    expect(occurrencesOn(data,'2026-12-14').map(o=>o.template.id)).toEqual(['new']);
  });
  it('retains recorded lessons even when a schedule end date is corrected earlier',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];
    data.classes=[{id:'old',title:'Old',days:[1],start:'10:00',end:'11:00',studentIds:['s1'],active:false,endsBefore:'2026-12-07'}];
    data.sessions[sessionId('old','2026-12-14')]={id:sessionId('old','2026-12-14'),status:'scheduled',attendance:{s1:'present'}};
    expect(occurrencesOn(data,'2026-12-14').map(o=>o.template.id)).toEqual(['old']);
  });
});

describe('schedule collision audit',()=>{
  it('rejects overlapping one-off and weekly lessons, including distant one-off dates',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];data.classes=[lesson('booked','2027-02-01','18:00','19:00')];
    const weekly:ClassTemplate={id:'weekly',title:'Weekly',days:[1],startsOn:'2026-12-07',start:'18:30',end:'19:30',studentIds:['s1'],active:true};
    expect(scheduleConflict(data,weekly,undefined,'2026-12-07')?.template.id).toBe('booked');
    expect(scheduleConflict(data,{...weekly,start:'19:00',end:'20:00'},undefined,'2026-12-07')).toBeUndefined();
    expect(scheduleConflict(data,lesson('another','2027-02-01','18:30','19:30'),undefined,'2026-12-07')?.template.id).toBe('booked');
  });
  it('checks rescheduled classes and ignores cancelled occurrences',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];data.classes=[lesson('a','2026-12-07','17:00','18:00'),lesson('b','2026-12-08','17:00','18:00')];
    expect(occurrenceConflict(data,sessionId('a','2026-12-07'),'2026-12-08','17:30','18:30')?.template.id).toBe('b');
    data.sessions[sessionId('b','2026-12-08')]={id:sessionId('b','2026-12-08'),status:'cancelled',attendance:{}};
    expect(occurrenceConflict(data,sessionId('a','2026-12-07'),'2026-12-08','17:30','18:30')).toBeUndefined();
    expect(addDays('2026-12-07',1)).toBe('2026-12-08');
  });
  it('finds a recurring class that starts months after a new weekly schedule',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];
    data.classes=[{id:'later',title:'Later',days:[1],startsOn:'2027-03-01',start:'18:00',end:'19:00',studentIds:['s1'],active:true}];
    const candidate:ClassTemplate={id:'new',title:'New',days:[1],startsOn:'2026-12-07',start:'18:30',end:'19:30',studentIds:['s1'],active:true};
    expect(scheduleConflict(data,candidate,undefined,'2026-12-07')?.template.id).toBe('later');
  });
  it('flags existing overlaps but ignores adjacent and cancelled classes',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];
    data.classes=[lesson('a','2026-12-07','17:00','18:00'),lesson('b','2026-12-07','17:30','18:30'),lesson('c','2026-12-07','18:30','19:00')];
    expect(scheduleOverlapsOn(data,'2026-12-07').map(pair=>pair.map(item=>item.template.id))).toEqual([['a','b']]);
    data.sessions[sessionId('b','2026-12-07')]={id:sessionId('b','2026-12-07'),status:'cancelled',attendance:{}};
    expect(scheduleOverlapsOn(data,'2026-12-07')).toEqual([]);
  });
  it('renaming account labels never changes ledger identity',()=>{
    const data=emptyData();data.students=[student('s1',1,100)];data.payments=[payment('p1','s1',1,50)];
    data.settings.accountNames=['Main','Second','Third','Fourth','Fifth'];
    expect(accountName(data,1)).toBe('Main');expect(data.payments[0].bank).toBe(1);
    expect(receivedForAccount(data,1,'2026-12','INR')).toBe(50);
  });
});
