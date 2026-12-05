export type Bank = 1 | 2 | 3 | 4 | 5;
export type FeeFrequency = 'monthly' | 'per-class';
export type AttendanceStatus = 'present' | 'absent';

export interface FeeRevision {
  effectiveMonth: string;
  fee: number;
  currency: string;
  frequency: FeeFrequency;
}

export interface BankRevision {
  effectiveMonth: string;
  bank: Bank;
}

export interface InactivePeriod {
  from: string;
  to?: string;
}

export interface Student {
  id: string;
  name: string;
  phone: string;
  country: string;
  bank: Bank;
  fee: number;
  currency: string;
  frequency: FeeFrequency;
  joined: string;
  active: boolean;
  notes: string;
  archivedOn?: string;
  feeHistory?: FeeRevision[];
  bankHistory?: BankRevision[];
  inactivePeriods?: InactivePeriod[];
}

export interface ClassTemplate {
  id: string;
  title: string;
  days: number[];
  start: string;
  end: string;
  studentIds: string[];
  oneOffDate?: string;
  startsOn?: string;
  endsBefore?: string;
  active: boolean;
  supersededBy?: string;
}

export interface SessionRecord {
  id: string;
  status: 'scheduled' | 'cancelled';
  attendance: Record<string, AttendanceStatus>;
  newDate?: string;
  newStart?: string;
  newEnd?: string;
}

export interface Payment {
  id: string;
  studentId: string;
  amount: number;
  currency: string;
  bank: Bank;
  date: string;
  billingMonth?: string;
  note: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface Settings {
  reminderLeadMinutes: number;
  reminderStartMode?: 'at-start' | 'after-end';
  reminderAfterDelayMinutes?: number;
  reminderRepeatMinutes: number;
  reminderWindowMinutes?: number;
  pushToken: string;
  accountNames?: [string, string, string, string, string];
}

export interface Data {
  version: 1;
  isDemo?: boolean;
  students: Student[];
  classes: ClassTemplate[];
  sessions: Record<string, SessionRecord>;
  payments: Payment[];
  settings: Settings;
  pendingCancellations?: string[];
}

export interface Occurrence {
  id: string;
  template: ClassTemplate;
  date: string;
  start: string;
  end: string;
  record?: SessionRecord;
}

export interface Reminder {
  id: string;
  dueAt: number;
  kind: 'attendance' | 'after-class' | 'fee';
  step?: number;
  total?: number;
}

export const emptyData = (): Data => ({
  version: 1,
  students: [],
  classes: [],
  sessions: {},
  payments: [],
  pendingCancellations: [],
  settings: {
    reminderLeadMinutes: 0,
    reminderStartMode: 'at-start',
    reminderAfterDelayMinutes: 0,
    reminderRepeatMinutes: 2,
    reminderWindowMinutes: 120,
    pushToken: '',
    accountNames: ['BankAcc1', 'BankAcc2', 'BankAcc3', 'BankAcc4', 'BankAcc5'],
  },
});

export const id = () => crypto.randomUUID();
export const isoDate = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
export const parseDate = (value: string) => {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (value: string, count: number) => {
  const d = parseDate(value);
  d.setDate(d.getDate() + count);
  return isoDate(d);
};
export const monthKey = (value: string) => value.slice(0, 7);
export const monthEnd = (month: string) =>
  `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()).padStart(2, '0')}`;
export const monthLabel = (key: string) =>
  new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
export const timeLabel = (value: string) =>
  new Date(`2000-01-01T${value}:00`).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export const durationLabel = (start: string, end: string) => {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const total = eh * 60 + em - (sh * 60 + sm);
  if (total <= 0) return '';
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours && mins) return `${hours}h ${mins}m`;
  if (hours) return `${hours}h`;
  return `${mins}m`;
};
export const cents = (value: number) => Math.round((value + Number.EPSILON) * 100);
export const money = (value: number) => cents(value) / 100;
export const validMoney = (value: number) =>
  Number.isFinite(value) &&
  value >= 0 &&
  Number.isSafeInteger(cents(value)) &&
  Math.abs(money(value) - value) < 0.0000001;

export const amount = (value: number, currency = 'INR') => {
  const rounded = money(value);
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(rounded);
  } catch {
    return `${currency} ${rounded.toFixed(2)}`;
  }
};

export const accountName = (data: Data, bank: Bank) =>
  data.settings.accountNames?.[bank - 1]?.trim() || `BankAcc${bank}`;
export const sessionId = (classId: string, date: string) => `${classId}|${date}`;
export const paymentBillingMonth = (payment: Payment) => payment.billingMonth || monthKey(payment.date);

export function whatsappUrl(phone: string, country: string, message?: string): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (!trimmed.startsWith('+') && digits.length === 10 && (!country || country.trim().toLowerCase() === 'india')) {
    digits = `91${digits}`;
  }
  if (digits.length < 7) return null;
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${digits}${query}`;
}

function revisionAtMonth<T extends { effectiveMonth: string }>(history: T[] | undefined, month: string): T | undefined {
  return history
    ?.filter(item => item.effectiveMonth <= month)
    .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth))
    .at(-1);
}

export function feeForMonth(student: Student, month: string): FeeRevision {
  return (
    revisionAtMonth(student.feeHistory, month) || {
      effectiveMonth: monthKey(student.joined),
      fee: student.fee,
      currency: student.currency,
      frequency: student.frequency,
    }
  );
}

export function bankForMonth(student: Student, month: string): Bank {
  return revisionAtMonth(student.bankHistory, month)?.bank || student.bank;
}

export function updateStudent(
  old: Student,
  updated: Student,
  effectiveMonth = monthKey(isoDate()),
  effectiveDate = isoDate(),
): Student {
  const next = { ...updated };
  if (old.fee !== updated.fee || old.currency !== updated.currency || old.frequency !== updated.frequency) {
    const history = old.feeHistory?.length
      ? [...old.feeHistory]
      : [{ effectiveMonth: monthKey(old.joined), fee: old.fee, currency: old.currency, frequency: old.frequency }];
    next.feeHistory = [
      ...history.filter(item => item.effectiveMonth < effectiveMonth),
      { effectiveMonth, fee: updated.fee, currency: updated.currency, frequency: updated.frequency },
    ];
  }
  if (old.bank !== updated.bank) {
    const history = old.bankHistory?.length
      ? [...old.bankHistory]
      : [{ effectiveMonth: monthKey(old.joined), bank: old.bank }];
    next.bankHistory = [...history.filter(item => item.effectiveMonth < effectiveMonth), { effectiveMonth, bank: updated.bank }];
  }
  if (updated.active) {
    if (!old.active) {
      const periods = old.inactivePeriods?.length
        ? [...old.inactivePeriods]
        : old.archivedOn
          ? [{ from: addDays(old.archivedOn, 1) }]
          : [];
      const last = periods.at(-1);
      if (last && !last.to) periods[periods.length - 1] = { ...last, to: effectiveDate };
      next.inactivePeriods = periods;
    }
    delete next.archivedOn;
  } else if (old.active) {
    next.archivedOn = effectiveDate;
  }
  return next;
}

export function occurrencesOn(data: Data, date: string): Occurrence[] {
  const weekday = parseDate(date).getDay();
  const out: Occurrence[] = [];
  for (const template of data.classes) {
    const inPeriod =
      (!template.startsOn || date >= template.startsOn) && (!template.endsBefore || date < template.endsBefore);
    const scheduled = template.oneOffDate ? template.oneOffDate === date : template.days.includes(weekday);
    if (scheduled) {
      const originId = sessionId(template.id, date);
      const record = data.sessions[originId];
      if (
        (Boolean(record) || (inPeriod && (template.active || Boolean(template.endsBefore)))) &&
        (!record?.newDate || record.newDate === date)
      ) {
        out.push({
          id: originId,
          template,
          date,
          start: record?.newStart || template.start,
          end: record?.newEnd || template.end,
          record,
        });
      }
    }
    for (const record of Object.values(data.sessions)) {
      if (record.id.startsWith(`${template.id}|`) && record.newDate === date && record.id !== sessionId(template.id, date)) {
        out.push({
          id: record.id,
          template,
          date,
          start: record.newStart || template.start,
          end: record.newEnd || template.end,
          record,
        });
      }
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

export function attendanceRate(data: Data, studentId: string, from: string, to: string) {
  let present = 0;
  let total = 0;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const item of occurrencesOn(data, date)) {
      if (!item.template.studentIds.includes(studentId) || item.record?.status === 'cancelled') continue;
      const status = item.record?.attendance[studentId];
      if (status) {
        total++;
        if (status === 'present') present++;
      }
    }
  }
  return { present, total, percent: total ? Math.round((present / total) * 100) : 0 };
}

export function dueForStudent(data: Data, student: Student, month: string, today = isoDate()): number {
  if (month < monthKey(student.joined) || (!student.active && !student.archivedOn && !student.inactivePeriods?.length))
    return 0;
  const inactiveOn = (date: string) =>
    student.inactivePeriods?.some(period => period.from <= date && (!period.to || date < period.to)) ||
    (!student.inactivePeriods?.length && Boolean(student.archivedOn && date > student.archivedOn));
  const terms = feeForMonth(student, month);
  if (terms.frequency === 'monthly') {
    for (let date = `${month}-01`; date <= monthEnd(month); date = addDays(date, 1)) {
      if (date >= student.joined && !inactiveOn(date)) return money(terms.fee);
    }
    return 0;
  }
  let count = 0;
  for (let date = `${month}-01`; date <= monthEnd(month) && date <= today; date = addDays(date, 1)) {
    if (date < student.joined || inactiveOn(date)) continue;
    for (const item of occurrencesOn(data, date)) {
      if (item.template.studentIds.includes(student.id) && item.record?.status !== 'cancelled') count++;
    }
  }
  return (cents(terms.fee) * count) / 100;
}

export const paidForStudent = (data: Data, studentId: string, month: string, currency?: string) =>
  data.payments
    .filter(
      p =>
        !p.voidedAt &&
        p.studentId === studentId &&
        paymentBillingMonth(p) === month &&
        (!currency || p.currency === currency),
    )
    .reduce((sum, p) => sum + cents(p.amount), 0) / 100;

export const pendingForStudent = (data: Data, student: Student, month: string, today = isoDate()) => {
  const currency = feeForMonth(student, month).currency;
  return (
    Math.max(0, cents(dueForStudent(data, student, month, today)) - cents(paidForStudent(data, student.id, month, currency))) /
    100
  );
};

export const creditForStudent = (data: Data, student: Student, month: string, today = isoDate()) => {
  const currency = feeForMonth(student, month).currency;
  return (
    Math.max(0, cents(paidForStudent(data, student.id, month, currency)) - cents(dueForStudent(data, student, month, today))) /
    100
  );
};

export function receivedForAccount(data: Data, bank: Bank, month: string, currency: string) {
  return (
    data.payments
      .filter(p => !p.voidedAt && p.bank === bank && monthKey(p.date) === month && p.currency === currency)
      .reduce((sum, p) => sum + cents(p.amount), 0) / 100
  );
}

export function pendingForAccount(data: Data, bank: Bank, month: string, currency: string, today = isoDate()) {
  return (
    data.students
      .filter(s => bankForMonth(s, month) === bank && feeForMonth(s, month).currency === currency)
      .reduce((sum, s) => sum + cents(pendingForStudent(data, s, month, today)), 0) / 100
  );
}

export function creditForAccount(data: Data, bank: Bank, month: string, currency: string, today = isoDate()) {
  return (
    data.students
      .filter(s => bankForMonth(s, month) === bank && feeForMonth(s, month).currency === currency)
      .reduce((sum, s) => sum + cents(creditForStudent(data, s, month, today)), 0) / 100
  );
}

const overlaps = (leftStart: string, leftEnd: string, rightStart: string, rightEnd: string) =>
  leftStart < rightEnd && rightStart < leftEnd;

const runsOn = (item: ClassTemplate, date: string) =>
  (!item.startsOn || date >= item.startsOn) &&
  (!item.endsBefore || date < item.endsBefore) &&
  (item.oneOffDate ? item.oneOffDate === date : item.days.includes(parseDate(date).getDay()));

export function scheduleConflict(
  data: Data,
  candidate: ClassTemplate,
  ignoreTemplateId?: string,
  from = isoDate(),
  ignoreOwnRecords = false,
): Occurrence | undefined {
  const first = candidate.startsOn && candidate.startsOn > from ? candidate.startsOn : from;
  const dates = new Set<string>();
  if (candidate.oneOffDate) {
    dates.add(candidate.oneOffDate);
  } else {
    for (let i = 0; i < 7; i++) dates.add(addDays(first, i));
    for (const item of data.classes) {
      if (item.oneOffDate && item.oneOffDate >= first) dates.add(item.oneOffDate);
      if (!item.oneOffDate && item.startsOn && item.startsOn >= first) {
        for (let i = 0; i < 7; i++) dates.add(addDays(item.startsOn, i));
      }
    }
    for (const record of Object.values(data.sessions)) {
      if (record.newDate && record.newDate >= first) dates.add(record.newDate);
    }
  }
  for (const date of [...dates].sort()) {
    if (date < from || !runsOn(candidate, date)) continue;
    const existing = occurrencesOn(data, date).find(
      item =>
        (item.template.id !== ignoreTemplateId || (!ignoreOwnRecords && Boolean(item.record))) &&
        item.record?.status !== 'cancelled' &&
        overlaps(candidate.start, candidate.end, item.start, item.end),
    );
    if (existing) return existing;
  }
  return undefined;
}

export function occurrenceConflict(
  data: Data,
  ownId: string,
  date: string,
  start: string,
  end: string,
): Occurrence | undefined {
  return occurrencesOn(data, date).find(
    item => item.id !== ownId && item.record?.status !== 'cancelled' && overlaps(start, end, item.start, item.end),
  );
}

export function scheduleOverlapsOn(data: Data, date: string): [Occurrence, Occurrence][] {
  const items = occurrencesOn(data, date).filter(item => item.record?.status !== 'cancelled');
  const conflicts: [Occurrence, Occurrence][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (overlaps(items[i].start, items[i].end, items[j].start, items[j].end)) conflicts.push([items[i], items[j]]);
    }
  }
  return conflicts;
}

export function saveClassSchedule(
  data: Data,
  initial: ClassTemplate | null,
  candidate: ClassTemplate,
  today = isoDate(),
): { data?: Data; error?: string } {
  if (!initial) {
    const conflict = scheduleConflict(data, candidate, undefined, today);
    if (conflict) {
      return {
        error: `${conflict.template.title} already uses ${conflict.date}, ${timeLabel(conflict.start)}–${timeLabel(conflict.end)}. Choose a different time.`,
      };
    }
    return { data: { ...data, classes: [...data.classes, candidate] } };
  }

  // Editing an existing one-off class while keeping it one-off updates it in place
  // so partial attendance stays attached without self-conflict or duplicate templates.
  if (initial.oneOffDate && candidate.oneOffDate) {
    const conflict = scheduleConflict(data, candidate, initial.id, candidate.oneOffDate, true);
    if (conflict) {
      return {
        error: `${conflict.template.title} already uses ${conflict.date}, ${timeLabel(conflict.start)}–${timeLabel(conflict.end)}. Choose a different time.`,
      };
    }
    const sessions = { ...data.sessions };
    if (initial.oneOffDate !== candidate.oneOffDate) {
      const oldKey = sessionId(initial.id, initial.oneOffDate);
      const existing = sessions[oldKey];
      if (existing) {
        delete sessions[oldKey];
        const nextKey = sessionId(initial.id, candidate.oneOffDate);
        sessions[nextKey] = { ...existing, id: nextKey, newDate: undefined, newStart: undefined, newEnd: undefined };
      }
    }
    const updated: ClassTemplate = { ...candidate, id: initial.id };
    return {
      data: {
        ...data,
        sessions,
        classes: data.classes.map(c => (c.id === initial.id ? updated : c)),
      },
    };
  }

  const effectiveOn = candidate.startsOn || today;
  const sessions = { ...data.sessions };
  for (const [key, record] of Object.entries(sessions)) {
    if (!key.startsWith(`${initial.id}|`)) continue;
    const origDate = key.slice(initial.id.length + 1);
    const effectiveDate = record.newDate || origDate;
    if (effectiveDate >= effectiveOn && Object.keys(record.attendance).length > 0) {
      return {
        error: `Attendance is already recorded for this class on ${effectiveDate}. Set the new schedule start date after ${effectiveDate}.`,
      };
    }
  }

  // Move or prune un-attended future records on or after effectiveOn so the old template doesn't ghost-overlap.
  for (const [key, record] of Object.entries(sessions)) {
    if (!key.startsWith(`${initial.id}|`)) continue;
    const origDate = key.slice(initial.id.length + 1);
    if (origDate >= effectiveOn) {
      delete sessions[key];
      if (runsOn(candidate, origDate)) {
        const nextKey = sessionId(candidate.id, origDate);
        sessions[nextKey] = { ...record, id: nextKey };
      }
    }
  }

  const prepared: Data = {
    ...data,
    sessions,
    classes: data.classes.map(c =>
      c.id === initial.id ? { ...c, active: false, endsBefore: effectiveOn, supersededBy: candidate.id } : c,
    ),
  };
  const conflictFrom = effectiveOn < today ? today : effectiveOn;
  const conflict = scheduleConflict(prepared, candidate, undefined, conflictFrom);
  if (conflict) {
    return {
      error: `${conflict.template.title} already uses ${conflict.date}, ${timeLabel(conflict.start)}–${timeLabel(conflict.end)}. Choose a different time.`,
    };
  }
  return {
    data: {
      ...prepared,
      classes: [...prepared.classes, candidate],
    },
  };
}

export function assignStudentToClasses(
  data: Data,
  studentId: string,
  targetClassIds: string[],
  effectiveOn = isoDate(),
): Data {
  const targetSet = new Set(targetClassIds);
  const classes: ClassTemplate[] = [];
  const sessions: Record<string, SessionRecord> = { ...data.sessions };

  for (const item of data.classes) {
    if (!item.active) {
      classes.push(item);
      continue;
    }
    const shouldInclude = targetSet.has(item.id);
    const currentlyIncluded = item.studentIds.includes(studentId);
    if (shouldInclude === currentlyIncluded) {
      classes.push(item);
      continue;
    }
    const nextIds = shouldInclude ? [...item.studentIds, studentId] : item.studentIds.filter(x => x !== studentId);

    let splitOn = effectiveOn;
    for (const [key, record] of Object.entries(sessions)) {
      if (!key.startsWith(`${item.id}|`)) continue;
      const origDate = key.slice(item.id.length + 1);
      if (origDate >= splitOn && Object.keys(record.attendance).length > 0) {
        splitOn = addDays(origDate, 1);
      }
    }

    if (!nextIds.length) {
      const hasAnyHistory = Object.keys(sessions).some(k => k.startsWith(`${item.id}|`));
      if (hasAnyHistory || (!item.oneOffDate && (!item.startsOn || item.startsOn < splitOn))) {
        const endDate = item.oneOffDate ? addDays(item.oneOffDate, 1) : splitOn;
        classes.push({ ...item, active: false, endsBefore: endDate });
        for (const [key, record] of Object.entries(sessions)) {
          if (key.startsWith(`${item.id}|`) && key.slice(item.id.length + 1) >= endDate && Object.keys(record.attendance).length === 0) {
            delete sessions[key];
          }
        }
      }
      continue;
    }

    if (item.oneOffDate) {
      classes.push({ ...item, studentIds: nextIds });
      continue;
    }

    const hasPastDates = !item.startsOn || item.startsOn < splitOn;
    if (!hasPastDates) {
      classes.push({ ...item, studentIds: nextIds });
      continue;
    }

    const nextId = id();
    classes.push({ ...item, active: false, endsBefore: splitOn, supersededBy: nextId });
    classes.push({
      ...item,
      id: nextId,
      studentIds: nextIds,
      startsOn: splitOn,
      endsBefore: undefined,
      active: true,
      supersededBy: undefined,
    });
    for (const [key, record] of Object.entries(sessions)) {
      if (!key.startsWith(`${item.id}|`)) continue;
      const origDate = key.slice(item.id.length + 1);
      if (origDate >= splitOn && Object.keys(record.attendance).length === 0) {
        delete sessions[key];
        const movedId = sessionId(nextId, origDate);
        sessions[movedId] = { ...record, id: movedId };
      }
    }
  }
  return { ...data, classes, sessions };
}

export function reminderTimes(data: Data, from = isoDate(), days = 30, now = Date.now()): Reminder[] {
  const result: Reminder[] = [];
  const startMode = data.settings.reminderStartMode || 'at-start';
  const leadMinutes = Math.max(0, data.settings.reminderLeadMinutes || 0);
  const afterDelayMinutes = Math.max(0, data.settings.reminderAfterDelayMinutes || 0);
  const repeat = Math.max(2, data.settings.reminderRepeatMinutes || 2) * 60_000;
  const windowMs = Math.max(repeat, (data.settings.reminderWindowMinutes ?? 120) * 60_000);

  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    for (const item of occurrencesOn(data, date)) {
      if (item.record?.status === 'cancelled') continue;
      const pending = item.template.studentIds.some(
        studentId => data.students.some(student => student.id === studentId && student.active) && !item.record?.attendance[studentId],
      );
      if (!pending) continue;
      const start = new Date(`${date}T${item.start}:00`).getTime();
      const end = new Date(`${date}T${item.end}:00`).getTime();
      const beginAt =
        startMode === 'after-end'
          ? (leadMinutes > 0 ? end - leadMinutes * 60_000 : end + afterDelayMinutes * 60_000)
          : start;
      const stopAt = end + windowMs;
      const slots: number[] = [];
      for (let at = beginAt; at <= stopAt; at += repeat) slots.push(at);
      const total = slots.length;
      slots.forEach((at, index) => {
        if (at > now) {
          result.push({
            id: `${item.id}:r:${at}`,
            dueAt: at,
            kind: at < end ? 'attendance' : 'after-class',
            step: index + 1,
            total,
          });
        }
      });
    }
    if (
      date.endsWith('-01') &&
      data.students.some(
        s => s.active && feeForMonth(s, monthKey(date)).frequency === 'monthly' && pendingForStudent(data, s, monthKey(date), date) > 0,
      )
    ) {
      const dueAt = new Date(`${date}T09:00:00`).getTime();
      if (dueAt > now) result.push({ id: `fees:${date}`, dueAt, kind: 'fee' });
    }
  }
  return result.sort((a, b) => a.dueAt - b.dueAt).slice(0, 2500);
}

export function queueCancellations(previous: Data, next: Data): Data {
  const before = new Set(reminderTimes(previous).map(reminder => reminder.id));
  const after = new Set(reminderTimes(next).map(reminder => reminder.id));
  const queued = new Set((previous.pendingCancellations || []).filter(reminderId => !after.has(reminderId)));
  for (const reminderId of before) if (!after.has(reminderId)) queued.add(reminderId);
  return { ...next, pendingCancellations: [...queued] };
}

export function archiveStudent(data: Data, studentId: string, effectiveOn = addDays(isoDate(), 1)): Data {
  const classes: ClassTemplate[] = [];
  const sessions: Record<string, SessionRecord> = { ...data.sessions };
  for (const item of data.classes) {
    if (!item.active || !item.studentIds.includes(studentId) || (item.oneOffDate && item.oneOffDate < effectiveOn)) {
      classes.push(item);
      continue;
    }
    const remaining = item.studentIds.filter(value => value !== studentId);
    const nextId = remaining.length ? id() : undefined;
    classes.push({ ...item, active: false, endsBefore: effectiveOn, supersededBy: nextId });
    if (nextId) {
      classes.push({
        ...item,
        id: nextId,
        studentIds: remaining,
        startsOn: item.startsOn && item.startsOn > effectiveOn ? item.startsOn : effectiveOn,
        endsBefore: undefined,
        active: true,
        supersededBy: undefined,
      });
      for (const [key, record] of Object.entries(sessions)) {
        if (!key.startsWith(`${item.id}|`)) continue;
        const origDate = key.slice(item.id.length + 1);
        if (origDate >= effectiveOn && !(studentId in record.attendance)) {
          delete sessions[key];
          const movedId = sessionId(nextId, origDate);
          sessions[movedId] = { ...record, id: movedId };
        }
      }
    }
  }
  return {
    ...data,
    sessions,
    students: data.students.map(student =>
      student.id === studentId
        ? {
            ...student,
            active: false,
            archivedOn: addDays(effectiveOn, -1),
            inactivePeriods: [...(student.inactivePeriods || []), { from: effectiveOn }],
          }
        : student,
    ),
    classes,
  };
}

export function demoData(): Data {
  const data = { ...emptyData(), isDemo: true };
  const today = isoDate();
  const names = [
    'Ananya Rao',
    'Arjun Nair',
    'Diya Menon',
    'Kavin Kumar',
    'Meera Iyer',
    'Rohan Shah',
    'Sahana Pillai',
    'Vikram Das',
    'Nila Krishnan',
    'Tara Patel',
    'Aditya N',
    'Ishita Sen',
    'Hari Prasad',
    'Leela Mohan',
    'Nikhil Raj',
  ];
  data.students = names.map((name, i) => ({
    id: id(),
    name,
    phone: '',
    country: i % 5 === 2 ? 'United Kingdom' : 'India',
    bank: (Math.floor(i / 3) + 1) as Bank,
    fee: 1500 + (i % 3) * 500,
    currency: 'INR',
    frequency: 'monthly',
    joined: addDays(today, -40),
    active: true,
    notes: '',
  }));
  data.classes = [
    {
      id: id(),
      title: 'Morning group',
      days: [1, 3, 5],
      start: '07:00',
      end: '08:00',
      studentIds: data.students.slice(0, 5).map(s => s.id),
      active: true,
    },
    {
      id: id(),
      title: 'Evening group',
      days: [2, 4, 6],
      start: '18:30',
      end: '20:30',
      studentIds: data.students.slice(5, 11).map(s => s.id),
      active: true,
    },
    {
      id: id(),
      title: 'Individual lessons',
      days: [0, 6],
      start: '16:00',
      end: '17:00',
      studentIds: data.students.slice(11).map(s => s.id),
      active: true,
    },
  ];
  data.payments = data.students.slice(0, 8).map((s, i) => ({
    id: id(),
    studentId: s.id,
    amount: s.fee,
    currency: 'INR',
    bank: s.bank,
    date: `${monthKey(today)}-${String(Math.min(5, parseDate(today).getDate())).padStart(2, '0')}`,
    note: i % 2 ? 'UPI' : 'Bank transfer',
  }));
  return data;
}
