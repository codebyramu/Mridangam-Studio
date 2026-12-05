import { describe, expect, it } from 'vitest';
import { emptyData, type Bank } from './model';
import { reportSheets } from './reports';
import { buildXlsx } from './xlsx';
import { strFromU8, unzipSync } from 'fflate';

describe('account workbook audit',()=>{
  it('keeps five receiving ledgers separate and reconciles totals with the summary',()=>{
    const data=emptyData();
    data.students=([1,2,3,4,5] as Bank[]).map(bank=>({id:`s${bank}`,name:`Student ${bank}`,phone:'',country:'India',bank,fee:100,currency:'INR',frequency:'monthly',joined:'2026-01-01',active:true,notes:''}));
    data.payments=([1,2,3,4,5] as Bank[]).map(bank=>({id:`p${bank}`,studentId:`s${bank}`,bank,amount:bank*10,date:'2026-12-05',billingMonth:'2026-12',currency:'INR',note:''}));
    data.payments.push({id:'cross',studentId:'s1',bank:5,amount:15,date:'2026-12-06',billingMonth:'2027-01',currency:'INR',note:'advance'});
    data.payments.push({id:'void',studentId:'s2',bank:2,amount:999,date:'2026-12-06',currency:'INR',note:'duplicate',voidedAt:'2026-12-06T10:00:00Z',voidReason:'duplicate'});
    const sheets=reportSheets(data,'2026-12','2026-12-31');
    expect(sheets.map(sheet=>sheet.name)).toEqual(['Summary','Account 1 - BankAcc1','Account 2 - BankAcc2','Account 3 - BankAcc3','Account 4 - BankAcc4','Account 5 - BankAcc5','Students','Attendance','Fee balances','Pending fees','Monthly reports']);
    expect(sheets[0].rows.find(row=>row[1]==='Received')).toEqual(['2026-12','Received','INR',165]);
    expect(sheets.slice(1,6).map(sheet=>sheet.rows.filter(row=>row[6]==='Received').reduce((sum,row)=>sum+Number(row[3]),0))).toEqual([10,20,30,40,65]);
    expect(sheets[2].rows.find(row=>row[6]==='Voided')?.[3]).toBe(999);
    expect(sheets[5].rows.find(row=>row[2]==='Student 1')?.[1]).toBe('2027-01');
    expect(sheets.find(sheet=>sheet.name==='Pending fees')?.rows).toHaveLength(5);
    const archive=unzipSync(buildXlsx(sheets));
    expect(strFromU8(archive['xl/workbook.xml'])).toContain('Account 5 - BankAcc5');
  });
  it('exports fractional fee credits without merging currencies',()=>{
    const data=emptyData();data.students=[{id:'s1',name:'One',phone:'',country:'India',bank:1,fee:0.3,currency:'INR',frequency:'monthly',joined:'2026-01-01',active:true,notes:''}];
    data.payments=[{id:'a',studentId:'s1',bank:1,amount:0.1,currency:'INR',date:'2026-12-05',note:''},{id:'b',studentId:'s1',bank:1,amount:0.4,currency:'INR',date:'2026-12-06',note:''},{id:'c',studentId:'s1',bank:2,amount:5,currency:'USD',date:'2026-12-06',note:''}];
    const sheets=reportSheets(data,'2026-12','2026-12-31');
    expect(sheets[0].rows.filter(row=>row[1]==='Received')).toEqual([['2026-12','Received','INR',0.5],['2026-12','Received','USD',5]]);
    expect(sheets.find(sheet=>sheet.name==='Fee balances')?.rows[0].slice(4)).toEqual([0.3,0.5,0,0.2]);
  });
});
