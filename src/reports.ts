import {
  accountName, bankForMonth, cents, creditForStudent, dueForStudent, feeForMonth,
  isoDate, monthKey, paidForStudent, paymentBillingMonth, pendingForStudent,
  type Bank, type Data, type Payment,
} from './model';
import type { Sheet } from './xlsx';

const byCurrency=(values:{amount:number;currency:string}[])=>Object.entries(values.reduce<Record<string,number>>((map,value)=>{
  map[value.currency]=(map[value.currency]||0)+cents(value.amount);return map;
},{})).map(([currency,value])=>[currency,value/100] as const);
const nextMonth=(month:string)=>{const [year,index]=month.split('-').map(Number);const date=new Date(year,index,1);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;};
const received=(data:Data,month:string)=>data.payments.filter(payment=>!payment.voidedAt&&monthKey(payment.date)===month);
const accountSheetName=(data:Data,bank:Bank)=>`Account ${bank} - ${accountName(data,bank)}`.replace(/[\[\]:*?/\\']/g,' ').trim().slice(0,31);
const studentName=(data:Data,payment:Payment)=>data.students.find(student=>student.id===payment.studentId)?.name||'Unknown';

export function reportSheets(data:Data,month:string,today=isoDate()):Sheet[]{
  const sheets:Sheet[]=[];
  const add=(name:string,headers:string[],rows:(string|number)[][])=>sheets.push({name,headers,rows});
  const balances=data.students.map(student=>{
    const currency=feeForMonth(student,month).currency;
    return {student,currency,due:dueForStudent(data,student,month,today),paid:paidForStudent(data,student.id,month,currency),pending:pendingForStudent(data,student,month,today),credit:creditForStudent(data,student,month,today)};
  });
  add('Summary',['Month','Metric','Currency','Amount'],[
    ...byCurrency(received(data,month)).map(([currency,value])=>[month,'Received',currency,value] as (string|number)[]),
    ...byCurrency(balances.filter(item=>item.pending>0).map(item=>({amount:item.pending,currency:item.currency}))).map(([currency,value])=>[month,'Pending',currency,value]),
    ...byCurrency(balances.filter(item=>item.credit>0).map(item=>({amount:item.credit,currency:item.currency}))).map(([currency,value])=>[month,'Credit',currency,value]),
  ]);
  for(const bank of [1,2,3,4,5] as Bank[]){
    add(accountSheetName(data,bank),['Date','Fee month','Student','Amount','Currency','Note','Status','Void reason'],
      data.payments.filter(payment=>payment.bank===bank).sort((a,b)=>b.date.localeCompare(a.date)).map(payment=>[
        payment.date,paymentBillingMonth(payment),studentName(data,payment),payment.amount,payment.currency,payment.note,
        payment.voidedAt?'Voided':'Received',payment.voidReason||'',
      ]));
  }
  add('Students',['Name','Phone','Country','Current account','Current fee','Currency','Frequency','Joined','Active','Notes'],
    data.students.map(student=>[student.name,student.phone,student.country,accountName(data,student.bank),student.fee,student.currency,student.frequency,student.joined,student.active?'Yes':'No',student.notes]));
  add('Attendance',['Original date','Class','Student','Status','Rescheduled date'],Object.values(data.sessions).sort((a,b)=>b.id.split('|')[1].localeCompare(a.id.split('|')[1])).flatMap(record=>{
    const [classId,date]=record.id.split('|'),template=data.classes.find(item=>item.id===classId);
    const ids=new Set([...Object.keys(record.attendance),...(template?.studentIds||[])]);
    return [...ids].map(studentId=>[date,template?.title||'Archived class',data.students.find(student=>student.id===studentId)?.name||'Unknown',record.status==='cancelled'?'No class (Cancelled)':record.attendance[studentId]||'Pending',record.newDate||'']);
  }));
  const balanceRows=balances.map(({student,currency,due,paid,pending,credit})=>[
    month,student.name,accountName(data,bankForMonth(student,month)),currency,due,paid,pending,credit,
  ] as (string|number)[]);
  add('Fee balances',['Month','Student','Assigned account','Currency','Due','Paid','Pending','Credit'],balanceRows);
  add('Pending fees',['Month','Student','Assigned account','Currency','Due','Paid','Pending'],balanceRows.filter(row=>Number(row[6])>0).map(row=>row.slice(0,7)));
  const firstMonth=data.payments.map(payment=>monthKey(payment.date)).sort()[0]||month;
  const monthly:(string|number)[][]=[];
  for(let current=firstMonth;current<=month;current=nextMonth(current))
    for(const [currency,value] of byCurrency(received(data,current)))monthly.push([current,currency,value]);
  add('Monthly reports',['Month','Currency','Received'],monthly);
  return sheets;
}
