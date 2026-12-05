import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AlertTriangle, Ban, BellRing, CalendarDays, Check, CheckCheck, ChevronLeft, ChevronRight,
  CircleHelp, Clock3, Download, FileSpreadsheet, Menu, MessageCircle, Phone,
  Plus, RefreshCw, Search, Settings2, ShieldCheck, Trash2, Users, Wallet, X,
} from 'lucide-react';
import {
  accountName, addDays, amount, archiveStudent, assignStudentToClasses, attendanceRate,
  bankForMonth, cents, creditForStudent, demoData, dueForStudent, durationLabel,
  emptyData, feeForMonth, id, isoDate, monthEnd, monthKey, monthLabel, occurrenceConflict,
  occurrencesOn, paidForStudent, parseDate, paymentBillingMonth, pendingForStudent,
  queueCancellations, reminderTimes, saveClassSchedule, scheduleConflict, scheduleOverlapsOn,
  timeLabel, updateStudent, validMoney, whatsappUrl,
  type Bank, type ClassTemplate, type Data, type Occurrence, type Payment, type Student,
} from './model';
import { clearVault, createVault, exportVault, migrateLegacy, openVault, restoreVault, saveVault } from './vault';
import { enablePush, syncPush, testPush } from './push';
import { buildXlsx } from './xlsx';
import { reportSheets } from './reports';
import './style.css';

type Tab = 'home' | 'attendance' | 'bank1' | 'bank2' | 'bank3' | 'bank4' | 'bank5';
type Dialog = 'student' | 'class' | 'payment' | null;

const bankTabs: Tab[] = ['bank1', 'bank2', 'bank3', 'bank4', 'bank5'];
const tabs: Tab[] = ['home', ...bankTabs, 'attendance'];
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fullDay = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const currenciesList = ['INR', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'SGD', 'AED'];
const countriesList = ['India', 'United States', 'United Kingdom', 'United Arab Emirates', 'Singapore', 'Australia', 'Canada', 'Malaysia'];

const download = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const isoMonth = (offset = 0) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return monthKey(isoDate(d));
};
const signedMonth = (month: string, offset: number) => {
  const d = parseDate(`${month}-01`);
  d.setMonth(d.getMonth() + offset);
  return monthKey(isoDate(d));
};
const grouped = (values: { amount: number; currency: string }[]) =>
  Object.entries(
    values.reduce<Record<string, number>>((map, value) => {
      map[value.currency] = (map[value.currency] || 0) + cents(value.amount);
      return map;
    }, {}),
  ).map(([currency, total]) => [currency, total / 100] as [string, number]);
const summary = (values: { amount: number; currency: string }[]) =>
  grouped(values)
    .map(([currency, value]) => amount(value, currency))
    .join(' · ') || '₹0';
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map(s => s[0] || '')
    .join('')
    .toUpperCase();
const nowClock = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const activePendingCount = (item: Occurrence, students: Student[]) =>
  item.template.studentIds.filter(
    studentId => students.some(s => s.id === studentId && s.active) && !item.record?.attendance[studentId],
  ).length;
const hasClassHistory = (data: Data, classId: string) =>
  Object.keys(data.sessions).some(key => key.startsWith(`${classId}|`));

function App() {
  const [exists, setExists] = useState<boolean | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [secret, setSecret] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [tab, setTab] = useState<Tab>(() => {
    const param = new URLSearchParams(location.search).get('tab') as Tab | null;
    return param && tabs.includes(param) ? param : 'home';
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetStep, setResetStep] = useState<0 | 1 | 2>(0);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [selectedDate, setSelectedDate] = useState(isoDate());
  const [month, setMonth] = useState(isoMonth());
  const [query, setQuery] = useState('');
  const [rosterFilter, setRosterFilter] = useState<'active' | 'all'>('active');
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [editingClass, setEditingClass] = useState<ClassTemplate | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [chartCurrency, setChartCurrency] = useState('INR');
  const [showAllPending, setShowAllPending] = useState(false);
  const [clock, setClock] = useState(nowClock);

  const keyRef = useRef<CryptoKey | null>(null);
  const dataRef = useRef<Data | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const syncChain = useRef<Promise<number>>(Promise.resolve(0));
  const pushTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const say = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 4500);
  };

  const persist = (next: Data) => {
    const key = keyRef.current;
    if (!key) return;
    saveChain.current = saveChain.current
      .then(() => saveVault(next, key))
      .catch(() => say('Save failed. Export a backup and check storage.'));
  };

  const performSync = (snapshotOverride?: Data) => {
    const run = syncChain.current
      .catch(() => 0)
      .then(async () => {
        const snapshot = snapshotOverride || dataRef.current;
        if (!snapshot) return 0;
        const { count, cancelledIds } = await syncPush(snapshot);
        if (cancelledIds.length && dataRef.current) {
          const sent = new Set(cancelledIds);
          const next = {
            ...dataRef.current,
            pendingCancellations: (dataRef.current.pendingCancellations || []).filter(reminderId => !sent.has(reminderId)),
          };
          dataRef.current = next;
          setData(next);
          persist(next);
        }
        return count;
      });
    syncChain.current = run;
    return run;
  };

  const flushSync = () => {
    if (pushTimer.current !== undefined) {
      window.clearTimeout(pushTimer.current);
      pushTimer.current = undefined;
    }
    const current = dataRef.current;
    if (current?.settings.pushToken && navigator.onLine) {
      performSync().catch(() => {});
    }
  };

  useEffect(() => {
    openVault()
      .then(result => {
        if (result === 'legacy') {
          setLegacy(true);
          setExists(true);
        } else if (result) {
          keyRef.current = result.key;
          dataRef.current = result.data;
          setData(result.data);
          setExists(true);
        } else {
          setExists(false);
        }
      })
      .catch(error => {
        setExists(false);
        setAuthError(error instanceof Error ? error.message : 'Could not access local storage.');
      });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(nowClock()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent<{ type?: string; tab?: Tab }>) => {
      if (event.data?.type === 'OPEN_TAB' && event.data.tab && tabs.includes(event.data.tab)) {
        const nextTab = event.data.tab;
        setTab(nextTab);
        setSelectedStudentId(null);
        setQuery('');
        if (nextTab === 'attendance') {
          const todayDate = isoDate();
          setSelectedDate(todayDate);
          setMonth(monthKey(todayDate));
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (resetStep) setResetStep(0);
      else if (recoveryKey) setRecoveryKey('');
      else if (dialog) setDialog(null);
      else if (selectedStudentId) setSelectedStudentId(null);
      else if (settingsOpen) setSettingsOpen(false);
      else if (accountsOpen) setAccountsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resetStep, recoveryKey, dialog, selectedStudentId, settingsOpen, accountsOpen]);

  useEffect(() => {
    if (!data) return;
    let last = 0;
    const refresh = () => {
      const current = dataRef.current;
      if (!current?.settings.pushToken || !navigator.onLine) return;
      if (Date.now() - last < 5 * 60 * 1000 && !current.pendingCancellations?.length) return;
      last = Date.now();
      performSync().catch(() => {});
    };
    refresh();
    window.addEventListener('online', refresh);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setClock(nowClock());
        refresh();
      } else if (document.visibilityState === 'hidden') {
        if (pushTimer.current !== undefined || dataRef.current?.pendingCancellations?.length) flushSync();
      }
    };
    const onPageHide = () => {
      if (pushTimer.current !== undefined || dataRef.current?.pendingCancellations?.length) flushSync();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [Boolean(data)]);

  const commit = (updater: (current: Data) => Data, immediateSync = false) => {
    const current = dataRef.current;
    if (!current || !keyRef.current) return;
    const next = queueCancellations(current, updater(current));
    dataRef.current = next;
    setData(next);
    persist(next);
    if (next.settings.pushToken && navigator.onLine) {
      window.clearTimeout(pushTimer.current);
      if (immediateSync) {
        pushTimer.current = undefined;
        performSync(next).catch(err => say(err instanceof Error ? err.message : 'Reminder sync failed. Open Settings to retry.'));
      } else {
        pushTimer.current = window.setTimeout(() => {
          pushTimer.current = undefined;
          performSync().catch(err => say(err instanceof Error ? err.message : 'Reminder sync failed. Open Settings to retry.'));
        }, 700);
      }
    }
  };

  const authenticate = async (withDemo = false) => {
    setBusy(true);
    setAuthError('');
    try {
      const result = legacy ? await migrateLegacy(secret) : await createVault(withDemo ? demoData() : emptyData());
      dataRef.current = result.data;
      keyRef.current = result.key;
      setData(result.data);
      setExists(true);
      setLegacy(false);
      setSecret('');
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Could not open local data.');
    } finally {
      setBusy(false);
    }
  };

  const openDialog = (kind: Dialog, student?: Student) => {
    setEditingStudent(student || null);
    if (kind === 'class') setEditingClass(null);
    setDialog(kind);
  };

  const selectTab = (next: Tab) => {
    setTab(next);
    setSelectedStudentId(null);
    setQuery('');
    history.replaceState(null, '', next === 'home' ? '/' : `/?tab=${next}`);
    window.requestAnimationFrame(() => {
      tabRefs.current[next]?.scrollIntoView({ inline: 'center', behavior: 'smooth', block: 'nearest' });
    });
  };

  const changeMonth = (offset: number) => {
    const next = signedMonth(month, offset);
    setMonth(next);
    setSelectedDate(`${next}-01`);
  };

  const goToday = () => {
    const t = isoDate();
    setSelectedDate(t);
    setMonth(monthKey(t));
  };

  const exitToSetup = async () => {
    const current = dataRef.current;
    if (current?.settings.pushToken.trim() && navigator.onLine) {
      const blank = { ...emptyData(), settings: { ...emptyData().settings, pushToken: current.settings.pushToken } };
      await syncPush(blank).catch(() => {});
    }
    await clearVault();
    keyRef.current = null;
    dataRef.current = null;
    setData(null);
    setExists(false);
    setLegacy(false);
    setSettingsOpen(false);
    setResetStep(0);
    setSelectedStudentId(null);
    setDialog(null);
    setTab('home');
    history.replaceState(null, '', '/');
  };

  const students = data?.students || [];
  const payments = data?.payments || [];
  const classes = data?.classes || [];
  const today = isoDate();
  const todayClasses = data ? occurrencesOn(data, today) : [];
  const pendingEndedToday = todayClasses.filter(
    item => item.record?.status !== 'cancelled' && clock >= item.start && activePendingCount(item, students) > 0,
  );

  const upcomingConflict = useMemo(() => {
    if (!data) return null;
    for (let i = 0; i < 30; i++) {
      const date = addDays(isoDate(), i);
      const pair = scheduleOverlapsOn(data, date)[0];
      if (pair) return { date, pair };
    }
    return null;
  }, [data]);

  const monthPayments = payments.filter(p => !p.voidedAt && monthKey(p.date) === month);
  const pending = students
    .map(s => ({
      student: s,
      amount: data ? pendingForStudent(data, s, month) : 0,
      currency: feeForMonth(s, month).currency,
    }))
    .filter(x => x.amount > 0);
  const currencies = [...new Set([...students.map(s => s.currency), ...payments.map(p => p.currency), 'INR'])];
  const effectiveChartCurrency = currencies.includes(chartCurrency) ? chartCurrency : currencies[0] || 'INR';
  const dashboardMonths = Array.from({ length: 6 }, (_, i) => signedMonth(month, i - 5));
  const chartValues = dashboardMonths.map(
    m =>
      payments
        .filter(p => !p.voidedAt && monthKey(p.date) === m && p.currency === effectiveChartCurrency)
        .reduce((sum, p) => sum + cents(p.amount), 0) / 100,
  );
  const maxChart = Math.max(1, ...chartValues);
  const chartSixMonthTotal = chartValues.reduce((sum, v) => sum + cents(v), 0) / 100;
  const chartYear = month.slice(0, 4);
  const chartYearTotal =
    payments
      .filter(p => !p.voidedAt && p.date.startsWith(`${chartYear}-`) && p.currency === effectiveChartCurrency)
      .reduce((sum, p) => sum + cents(p.amount), 0) / 100;

  const markStudentAttendance = (item: Occurrence, studentId: string, status: 'present' | 'absent' | null) => {
    commit(d => {
      const old = d.sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
      const attendance = { ...old.attendance };
      if (status) attendance[studentId] = status;
      else delete attendance[studentId];
      return { ...d, sessions: { ...d.sessions, [item.id]: { ...old, status: 'scheduled', attendance } } };
    }, true);
  };

  const markAllAttendance = (item: Occurrence, status: 'present' | 'absent' | null) => {
    const activeIds = item.template.studentIds.filter(studentId => students.some(s => s.id === studentId && s.active));
    commit(d => {
      const old = d.sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
      const attendance = { ...old.attendance };
      if (status) {
        for (const studentId of activeIds) attendance[studentId] = status;
      } else {
        for (const studentId of item.template.studentIds) delete attendance[studentId];
      }
      return { ...d, sessions: { ...d.sessions, [item.id]: { ...old, status: 'scheduled', attendance } } };
    }, true);
    if (status === 'present') say(`Marked ${activeIds.length} present`);
    else if (status === 'absent') say(`Marked ${activeIds.length} absent`);
    else say('Cleared marks');
  };

  const notifyCompletion = (body: string) => {
    if ('serviceWorker' in navigator && 'Notification' in window && Notification.permission === 'granted') {
      navigator.serviceWorker.ready
        .then(reg =>
          reg.showNotification('Mridangam Studio', {
            body,
            icon: '/icon-512.png',
            badge: '/icon-512.png',
            data: { tab: 'attendance', url: '/?tab=attendance' },
          }),
        )
        .catch(() => {});
    }
  };

  const saveSessionAttendance = (item: Occurrence) => {
    flushSync();
    const current = dataRef.current;
    if (!current) return;
    const rem = activePendingCount(item, current.students);
    if (rem > 0) {
      say(`Saved — ${rem} ${rem === 1 ? 'student' : 'students'} still pending`);
      return;
    }
    const dayAllDone = occurrencesOn(current, item.date).every(
      occ => occ.record?.status === 'cancelled' || activePendingCount(occ, current.students) === 0,
    );
    if (dayAllDone) {
      const msg = item.date === today ? "Today's attendance complete!" : `Attendance complete for ${item.date}`;
      say(msg);
      notifyCompletion(msg);
    } else {
      say(`Attendance saved for ${item.template.title}`);
    }
  };

  const toggleNoClass = (item: Occurrence) => {
    const current = dataRef.current;
    if (!current) return;
    if (item.record?.status === 'cancelled') {
      const conflict = occurrenceConflict(current, item.id, item.date, item.start, item.end);
      if (conflict) {
        alert(`${conflict.template.title} already uses this time. Choose another time before restoring.`);
        return;
      }
      commit(d => {
        const old = d.sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
        return { ...d, sessions: { ...d.sessions, [item.id]: { ...old, status: 'scheduled' } } };
      }, true);
      say('Class restored');
      return;
    }
    const markedCount = Object.keys(item.record?.attendance || {}).length;
    if (markedCount > 0 && !confirm('Attendance is already partially marked. Mark this session as No class?')) return;
    commit(d => {
      const old = d.sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
      return { ...d, sessions: { ...d.sessions, [item.id]: { ...old, status: 'cancelled' } } };
    }, true);
    say('Marked as No class');
  };

  const markDayNoClass = (date: string) => {
    const current = dataRef.current;
    if (!current) return;
    const activeSessions = occurrencesOn(current, date).filter(item => item.record?.status !== 'cancelled');
    if (!activeSessions.length) return;
    if (!confirm(`Mark all ${activeSessions.length} classes on this day as No class?`)) return;
    commit(d => {
      const sessions = { ...d.sessions };
      for (const item of activeSessions) {
        const old = sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
        sessions[item.id] = { ...old, status: 'cancelled' };
      }
      return { ...d, sessions };
    }, true);
    say('All classes marked as No class');
  };

  if (exists === null) return <div className="loading">Opening studio…</div>;
  if (!data) {
    return (
      <div className="auth-page">
        <div className="auth-mark">◉</div>
        <div className="auth-card">
          <div className="eyebrow">PRIVATE STUDIO MANAGER</div>
          <h1>Mridangam Studio</h1>
          <p>
            {legacy
              ? 'Enter your old passphrase once to move existing records to passwordless access.'
              : 'Your studio opens directly on this iPhone. Create local records or try fictional demo data.'}
          </p>
          {legacy && (
            <>
              <label className="field-label">Old passphrase</label>
              <input
                type="password"
                value={secret}
                onChange={e => setSecret(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') authenticate();
                }}
              />
            </>
          )}
          {authError && <div className="error">{authError}</div>}
          <button className="primary full" disabled={busy} onClick={() => authenticate()}>
            {busy ? 'Please wait…' : legacy ? 'Move existing records' : 'Create empty studio'}
          </button>
          {!legacy && (
            <button className="subtle full" disabled={busy} onClick={() => authenticate(true)}>
              Try fictional demo data
            </button>
          )}
          <div className="auth-note">
            <ShieldCheck size={17} /> Encrypted local data opens with this device. Use a phone screen lock and keep a separate
            backup.
          </div>
          <RestoreButton
            onRestore={async (text, key) => {
              const result = await restoreVault(text, key);
              dataRef.current = result.data;
              keyRef.current = result.key;
              setData(result.data);
              setExists(true);
              setLegacy(false);
            }}
          />
        </div>
      </div>
    );
  }

  const bank = tab.startsWith('bank') ? (Number(tab.slice(4)) as Bank) : null;
  const bankStudents = bank
    ? students.filter(
        s =>
          s.bank === bank ||
          (bankForMonth(s, month) === bank &&
            (pendingForStudent(data, s, month) > 0 || creditForStudent(data, s, month) > 0)),
      )
    : [];
  const bankPayments = bank ? payments.filter(p => monthKey(p.date) === month && p.bank === bank) : [];
  const bankPending = bank ? pending.filter(p => bankForMonth(p.student, month) === bank) : [];
  const bankCredits = bank
    ? students
        .filter(s => bankForMonth(s, month) === bank)
        .map(s => ({ amount: creditForStudent(data, s, month), currency: feeForMonth(s, month).currency }))
        .filter(p => p.amount > 0)
    : [];
  const selectedStudent = selectedStudentId ? students.find(s => s.id === selectedStudentId) || null : null;
  const selectedStudentPayments = selectedStudent
    ? payments.filter(p => p.studentId === selectedStudent.id).sort((a, b) => b.date.localeCompare(a.date))
    : [];
  const selectedStudentRate = selectedStudent
    ? attendanceRate(data, selectedStudent.id, `${month}-01`, monthEnd(month) < today ? monthEnd(month) : today)
    : null;
  const selectedStudentClasses = selectedStudent
    ? classes.filter(c => c.active && c.studentIds.includes(selectedStudent.id))
    : [];
  const selectedOccurrences = occurrencesOn(data, selectedDate);
  const selectedConflicts = scheduleOverlapsOn(data, selectedDate);
  const hasActiveScheduledOnSelected = selectedOccurrences.some(o => o.record?.status !== 'cancelled');
  const activeTemplates = classes.filter(c => c.active);
  const pastTemplates = classes.filter(c => !c.active);
  const filteredRoster = students.filter(
    s => (rosterFilter === 'all' || s.active) && s.name.toLowerCase().includes(query.toLowerCase()),
  );

  const exportExcelReport = async () => {
    const bytes = buildXlsx(reportSheets(data, month));
    download(
      `mridangam-report-${month}.xlsx`,
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    );
    say('Excel report downloaded');
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-icon">◉</span>
          <span>
            Mridangam <b>Studio</b>
          </span>
        </div>
        <div className="header-actions">
          <button className="icon-button" title="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings2 size={20} />
          </button>
        </div>
      </header>
      <nav className="tabs" aria-label="Main navigation">
        {tabs.map(item => (
          <button
            key={item}
            ref={el => {
              tabRefs.current[item] = el;
            }}
            onClick={() => selectTab(item)}
            className={tab === item ? 'active' : ''}
          >
            {item === 'home' ? 'Home' : item === 'attendance' ? 'Attendance' : accountName(data, Number(item.slice(4)) as Bank)}
          </button>
        ))}
      </nav>
      {data.isDemo && (
        <div className="demo-banner">
          <span>Demo mode (fictional sample data)</span>
          <button className="demo-exit" onClick={() => exitToSetup()}>
            Back to start screen
          </button>
        </div>
      )}
      <main>
        {tab === 'home' && (
          <>
            <div className="page-head">
              <div>
                <div className="eyebrow">YOUR STUDIO AT A GLANCE</div>
                <h1>
                  Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}
                  <span className="period">.</span>
                </h1>
                <p>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
              </div>
              <div className="page-head-actions">
                <button className="outline" onClick={() => openDialog('payment')}>
                  <Wallet size={16} /> Record payment
                </button>
                <button className="outline" onClick={() => openDialog('student')}>
                  <Users size={16} /> Add student
                </button>
                <button className="primary" onClick={() => openDialog('class')}>
                  <Plus size={17} /> Add class
                </button>
              </div>
            </div>

            {pendingEndedToday.map(item => {
              const count = activePendingCount(item, students);
              return (
                <div className="alert-card" key={`due-${item.id}`}>
                  <div className="alert-card-head">
                    <span className="alert-icon">
                      <BellRing size={18} />
                    </span>
                    <div>
                      <strong>{clock >= item.end ? 'Class ended — take attendance' : 'Class in progress — take attendance'}</strong>
                      <small>
                        {item.template.title} · {timeLabel(item.start)} – {timeLabel(item.end)} · {count}{' '}
                        {count === 1 ? 'student' : 'students'} pending
                      </small>
                    </div>
                  </div>
                  <div className="alert-card-actions">
                    <button className="quick-present" onClick={() => markAllAttendance(item, 'present')}>
                      <CheckCheck size={16} /> Mark all present
                    </button>
                    <button
                      className="outline"
                      onClick={() => {
                        setSelectedDate(today);
                        setMonth(monthKey(today));
                        selectTab('attendance');
                      }}
                    >
                      Mark individually
                    </button>
                    <button className="quick-noclass" onClick={() => toggleNoClass(item)}>
                      <Ban size={15} /> No class
                    </button>
                  </div>
                </div>
              );
            })}

            {upcomingConflict && (
              <button
                className="warning-banner"
                onClick={() => {
                  setMonth(monthKey(upcomingConflict.date));
                  setSelectedDate(upcomingConflict.date);
                  selectTab('attendance');
                }}
              >
                Schedule overlap on {upcomingConflict.date}: {upcomingConflict.pair[0].template.title} and{' '}
                {upcomingConflict.pair[1].template.title}. Review classes <ChevronRight size={17} />
              </button>
            )}

            <div className="stat-grid">
              <Stat
                label="Active students"
                value={String(students.filter(s => s.active).length)}
                icon={<Users size={19} />}
                tone="purple"
              />
              <Stat
                label="Today's classes"
                value={String(todayClasses.filter(c => c.record?.status !== 'cancelled').length)}
                icon={<CalendarDays size={19} />}
                tone="blue"
              />
              <Stat
                label={`Received · ${monthLabel(month)}`}
                value={summary(monthPayments)}
                icon={<Wallet size={19} />}
                tone="green"
              />
              <Stat
                label={`Pending · ${monthLabel(month)}`}
                value={summary(pending.map(p => ({ amount: p.amount, currency: p.currency })))}
                icon={<Clock3 size={19} />}
                tone="orange"
              />
            </div>

            <div className="home-grid">
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">SCHEDULE</div>
                    <h2>Today's classes</h2>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => {
                      setSelectedDate(today);
                      setMonth(monthKey(today));
                      selectTab('attendance');
                    }}
                  >
                    View attendance <ChevronRight size={16} />
                  </button>
                </div>
                {todayClasses.length ? (
                  todayClasses.map(item => (
                    <ClassRow
                      key={item.id}
                      item={item}
                      students={students}
                      onOpen={() => {
                        setSelectedDate(today);
                        setMonth(monthKey(today));
                        selectTab('attendance');
                      }}
                    />
                  ))
                ) : (
                  <Empty icon={<CalendarDays />} title="No classes today" description="Add a class to build your schedule." />
                )}
              </section>
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">PAYMENTS</div>
                    <h2>Fees to review</h2>
                  </div>
                  <span className="count-pill">{pending.length} students</span>
                </div>
                {pending.length ? (
                  (showAllPending ? pending : pending.slice(0, 5)).map(({ student, amount: value, currency: cur }) => {
                    const msg = `Namaskaram ${student.name}, gentle reminder regarding mridangam class fees of ${amount(value, cur)} for ${monthLabel(month)}.`;
                    const wa = student.phone ? whatsappUrl(student.phone, student.country, msg) : null;
                    return (
                      <div className="student-row-wrap" key={student.id}>
                        <button className="student-row" onClick={() => setSelectedStudentId(student.id)}>
                          <Avatar name={student.name} />
                          <span className="row-main">
                            <b>{student.name}</b>
                            <small>
                              {accountName(data, bankForMonth(student, month))} ·{' '}
                              {feeForMonth(student, month).frequency === 'monthly' ? 'Monthly' : 'Per class'}
                            </small>
                          </span>
                          <strong>{amount(value, cur)}</strong>
                        </button>
                        {wa && (
                          <a
                            className="icon-button wa-icon"
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`WhatsApp ${student.name}`}
                          >
                            <MessageCircle size={16} />
                          </a>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <Empty icon={<Check />} title="All caught up" description="No pending fees for this month." />
                )}
                {pending.length > 5 && (
                  <button className="text-button footnote" onClick={() => setShowAllPending(!showAllPending)}>
                    {showAllPending ? 'Show fewer' : `Show all ${pending.length} pending students`}
                  </button>
                )}
              </section>
            </div>

            <div className="home-grid">
              <section className="card chart-card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">REPORT</div>
                    <h2>Monthly income</h2>
                  </div>
                  <select value={effectiveChartCurrency} onChange={e => setChartCurrency(e.target.value)} className="small-select">
                    {currencies.map(c => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="chart">
                  {chartValues.map((value, i) => (
                    <div className="chart-column" key={dashboardMonths[i]}>
                      <span className="chart-value">{value ? amount(value, effectiveChartCurrency) : ''}</span>
                      <div className="chart-track">
                        <div style={{ height: `${Math.max(value ? 7 : 0, (value / maxChart) * 100)}%` }} />
                      </div>
                      <small>{monthLabel(dashboardMonths[i]).split(' ')[0].slice(0, 3)}</small>
                    </div>
                  ))}
                </div>
                <p className="muted footnote">
                  6-mo total: <b>{amount(chartSixMonthTotal, effectiveChartCurrency)}</b> · {chartYear} total:{' '}
                  <b>{amount(chartYearTotal, effectiveChartCurrency)}</b>
                </p>
              </section>
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">CALENDAR</div>
                    <h2>{monthLabel(month)}</h2>
                  </div>
                  <div className="mini-actions">
                    {month !== isoMonth() && (
                      <button className="text-button" onClick={goToday}>
                        Today
                      </button>
                    )}
                    <button className="icon-button" onClick={() => changeMonth(-1)}>
                      <ChevronLeft size={18} />
                    </button>
                    <button className="icon-button" onClick={() => changeMonth(1)}>
                      <ChevronRight size={18} />
                    </button>
                  </div>
                </div>
                <Calendar
                  data={data}
                  month={month}
                  selected={selectedDate}
                  onSelect={date => {
                    setSelectedDate(date);
                    selectTab('attendance');
                  }}
                />
              </section>
            </div>
          </>
        )}

        {bank && (
          <>
            <div className="page-head">
              <div>
                <div className="eyebrow">ACCOUNT LEDGER</div>
                <h1>
                  {accountName(data, bank)}
                  <span className="period">.</span>
                </h1>
                <p>Current roster, received payments and assigned pending fees · {monthLabel(month)}</p>
              </div>
              <div className="page-head-actions">
                <button className="outline" onClick={() => openDialog('payment')}>
                  <Wallet size={16} /> Record payment
                </button>
                <button className="primary" onClick={() => openDialog('student')}>
                  <Plus size={17} /> Add student
                </button>
              </div>
            </div>
            <div className="month-control">
              <button className="icon-button" onClick={() => changeMonth(-1)}>
                <ChevronLeft size={18} />
              </button>
              <b>{monthLabel(month)}</b>
              <button className="icon-button" onClick={() => changeMonth(1)}>
                <ChevronRight size={18} />
              </button>
              {month !== isoMonth() && (
                <button className="text-button" onClick={goToday}>
                  Today
                </button>
              )}
            </div>
            <div className="stat-grid bank-stats">
              <Stat
                label="Active students"
                value={String(students.filter(s => s.bank === bank && s.active).length)}
                icon={<Users size={19} />}
                tone="purple"
              />
              <Stat
                label="Received here"
                value={summary(bankPayments.filter(payment => !payment.voidedAt))}
                icon={<Wallet size={19} />}
                tone="green"
              />
              <Stat
                label="Pending assigned"
                value={summary(bankPending.map(p => ({ amount: p.amount, currency: p.currency })))}
                icon={<Clock3 size={19} />}
                tone="orange"
              />
              <Stat label="Credits" value={summary(bankCredits)} icon={<Check size={19} />} tone="blue" />
            </div>
            <div className="home-grid">
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">ROSTER</div>
                    <h2>Students</h2>
                  </div>
                  <span className="count-pill">{bankStudents.length}</span>
                </div>
                <div className="search-box">
                  <Search size={17} />
                  <input placeholder="Search by name or phone" value={query} onChange={e => setQuery(e.target.value)} />
                  {query && (
                    <button className="icon-button" onClick={() => setQuery('')} aria-label="Clear search">
                      <X size={15} />
                    </button>
                  )}
                </div>
                {bankStudents
                  .filter(
                    s =>
                      s.name.toLowerCase().includes(query.toLowerCase()) ||
                      s.phone.toLowerCase().includes(query.toLowerCase()),
                  )
                  .map(student => {
                    const terms = feeForMonth(student, month);
                    const dueAmt = dueForStudent(data, student, month);
                    const pendAmt = pendingForStudent(data, student, month);
                    const credAmt = creditForStudent(data, student, month);
                    const moved = student.bank !== bank;
                    return (
                      <div className="student-row-wrap" key={student.id}>
                        <button className="student-row" onClick={() => setSelectedStudentId(student.id)}>
                          <Avatar name={student.name} />
                          <span className="row-main">
                            <b>{student.name}</b>
                            <small>
                              {amount(terms.fee, terms.currency)} / {terms.frequency === 'monthly' ? 'month' : 'class'}
                              {!student.active ? ' · Archived' : ''}
                              {moved ? ` · Moved to ${accountName(data, student.bank)}` : ''}
                            </small>
                          </span>
                          <span
                            className={`status ${
                              pendAmt > 0 ? 'pending' : credAmt > 0 ? 'credit' : dueAmt > 0 ? 'paid' : 'cancelled'
                            }`}
                          >
                            {pendAmt > 0
                              ? `Pending ${amount(pendAmt, terms.currency)}`
                              : credAmt > 0
                                ? `Credit ${amount(credAmt, terms.currency)}`
                                : dueAmt > 0
                                  ? 'Paid'
                                  : 'No due'}
                          </span>
                        </button>
                        {pendAmt > 0 && (
                          <button
                            className="mini-pay"
                            title={`Record payment for ${student.name}`}
                            onClick={() => openDialog('payment', student)}
                          >
                            + Pay
                          </button>
                        )}
                      </div>
                    );
                  })}
                {bankStudents.length === 0 && (
                  <Empty icon={<Users />} title="No students yet" description="Add a student assigned to this account." />
                )}
              </section>
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">LEDGER</div>
                    <h2>Payments this month</h2>
                  </div>
                  <button className="text-button" onClick={() => openDialog('payment')}>
                    Record payment <Plus size={16} />
                  </button>
                </div>
                {bankPayments
                  .slice()
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map(payment => (
                    <div className="payment-detail" key={payment.id}>
                      <PaymentRow
                        payment={payment}
                        student={students.find(s => s.id === payment.studentId)}
                        bankLabel={accountName(data, payment.bank)}
                      />
                      {!payment.voidedAt && (
                        <button
                          className="icon-button danger"
                          title="Void payment"
                          onClick={() => {
                            const reason = prompt('Reason for voiding this payment');
                            if (reason?.trim()) {
                              commit(d => ({
                                ...d,
                                payments: d.payments.map(p =>
                                  p.id === payment.id ? { ...p, voidedAt: new Date().toISOString(), voidReason: reason.trim() } : p,
                                ),
                              }));
                              say('Payment voided');
                            }
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  ))}
                {!bankPayments.length && (
                  <Empty icon={<Wallet />} title="No payments this month" description="Record a payment when a student pays." />
                )}
                <div className="card-footer-actions">
                  <button className="outline" onClick={exportExcelReport}>
                    <FileSpreadsheet size={16} /> Export Excel report
                  </button>
                </div>
              </section>
            </div>
          </>
        )}

        {tab === 'attendance' && (
          <>
            <div className="page-head">
              <div>
                <div className="eyebrow">CLASSES & ATTENDANCE</div>
                <h1>
                  Attendance<span className="period">.</span>
                </h1>
                <p>Tap Present, Absent, Mark all present, or No class.</p>
              </div>
              <button className="primary" onClick={() => openDialog('class')}>
                <Plus size={17} /> Add class
              </button>
            </div>
            <div className="attendance-grid">
              <section className="card">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">SELECT DATE</div>
                    <h2>{monthLabel(month)}</h2>
                  </div>
                  <div className="mini-actions">
                    <button className="icon-button" onClick={() => changeMonth(-1)}>
                      <ChevronLeft size={18} />
                    </button>
                    <button className="icon-button" onClick={() => changeMonth(1)}>
                      <ChevronRight size={18} />
                    </button>
                  </div>
                </div>
                <Calendar data={data} month={month} selected={selectedDate} onSelect={setSelectedDate} />
                <div className="divider" />
                <div className="section-head">
                  <h2>Class schedules</h2>
                  <span className="count-pill">{activeTemplates.length}</span>
                </div>
                {activeTemplates.map(item => {
                  const hasHistory = hasClassHistory(data, item.id);
                  return (
                    <div className="template-row" key={item.id}>
                      <span>
                        <b>{item.title}</b>
                        <small>
                          {item.oneOffDate || item.days.map(d => weekdays[d]).join(', ')} · {timeLabel(item.start)}–
                          {timeLabel(item.end)}
                        </small>
                      </span>
                      <div className="mini-actions">
                        <button
                          className="text-button"
                          onClick={() => {
                            setEditingClass(item);
                            setDialog('class');
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="text-button"
                          onClick={() => {
                            if (hasHistory) {
                              if (!confirm('Archive this class schedule? Past classes and attendance will be retained.')) return;
                              commit(d => ({
                                ...d,
                                classes: d.classes.map(c =>
                                  c.id === item.id ? { ...c, active: false, endsBefore: addDays(isoDate(), 1) } : c,
                                ),
                              }));
                              say('Class archived');
                            } else {
                              if (!confirm(`Delete "${item.title}"? No attendance has been recorded for it yet.`)) return;
                              commit(d => ({ ...d, classes: d.classes.filter(c => c.id !== item.id) }));
                              say('Class deleted');
                            }
                          }}
                        >
                          {hasHistory ? 'Archive' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {!activeTemplates.length && <p className="muted footnote">No active class schedules yet.</p>}
                {pastTemplates.length > 0 && (
                  <details className="past-templates">
                    <summary>Archived & past schedules ({pastTemplates.length})</summary>
                    {pastTemplates.map(item => (
                      <div className="template-row" key={item.id}>
                        <span>
                          <b>{item.title}</b>
                          <small>
                            {item.oneOffDate || item.days.map(d => weekdays[d]).join(', ')} · {timeLabel(item.start)}
                          </small>
                        </span>
                        <div className="mini-actions">
                          {!item.supersededBy ? (
                            <button
                              className="text-button"
                              onClick={() => {
                                const conflict = scheduleConflict(
                                  data,
                                  { ...item, active: true, endsBefore: undefined },
                                  item.id,
                                );
                                if (conflict) {
                                  alert(`${conflict.template.title} already uses this time. Edit the schedule instead.`);
                                  return;
                                }
                                commit(d => ({
                                  ...d,
                                  classes: d.classes.map(c =>
                                    c.id === item.id ? { ...c, active: true, endsBefore: undefined } : c,
                                  ),
                                }));
                                say('Class restored');
                              }}
                            >
                              Restore
                            </button>
                          ) : (
                            <small className="muted">Updated</small>
                          )}
                        </div>
                      </div>
                    ))}
                  </details>
                )}
              </section>

              <section className="card attendance-list">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">
                      {new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-IN', {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long',
                      })}
                    </div>
                    <h2>
                      {selectedOccurrences.length} {selectedOccurrences.length === 1 ? 'class' : 'classes'} scheduled
                    </h2>
                  </div>
                  <div className="mini-actions">
                    {hasActiveScheduledOnSelected && (
                      <button className="outline compact-btn" onClick={() => markDayNoClass(selectedDate)}>
                        <Ban size={14} /> No class today
                      </button>
                    )}
                    <button className="text-button" onClick={goToday}>
                      Today
                    </button>
                  </div>
                </div>
                {selectedConflicts.length > 0 && (
                  <div className="warning-banner" role="alert">
                    {selectedConflicts.length} overlapping class pair{selectedConflicts.length === 1 ? '' : 's'} on this date.
                    Edit or reschedule a class.
                  </div>
                )}
                {selectedOccurrences.length ? (
                  selectedOccurrences.map(item => (
                    <SessionCard
                      key={item.id}
                      item={item}
                      data={data}
                      onMark={(studentId, status) => markStudentAttendance(item, studentId, status)}
                      onMarkAll={status => markAllAttendance(item, status)}
                      onSaveAttendance={() => saveSessionAttendance(item)}
                      onCancel={() => toggleNoClass(item)}
                      onReschedule={(newDate, newStart, newEnd) => {
                        const conflict = occurrenceConflict(data, item.id, newDate, newStart, newEnd);
                        if (conflict) {
                          alert(
                            `${conflict.template.title} already uses ${newDate}, ${timeLabel(conflict.start)}–${timeLabel(conflict.end)}.`,
                          );
                          return false;
                        }
                        commit(d => {
                          const old = d.sessions[item.id] || { id: item.id, status: 'scheduled' as const, attendance: {} };
                          return {
                            ...d,
                            sessions: {
                              ...d.sessions,
                              [item.id]: { ...old, status: 'scheduled', newDate, newStart, newEnd },
                            },
                          };
                        }, true);
                        say('Class rescheduled');
                        return true;
                      }}
                    />
                  ))
                ) : (
                  <Empty
                    icon={<CalendarDays />}
                    title="No classes on this day"
                    description="Choose another date or add a class schedule."
                  />
                )}
              </section>
            </div>

            <section className="card roster-card">
              <div className="section-head">
                <div>
                  <div className="eyebrow">MONTHLY ROSTER · {monthLabel(month)}</div>
                  <h2>All students</h2>
                </div>
                <div className="mini-actions">
                  <button
                    className={`filter-pill ${rosterFilter === 'active' ? 'active' : ''}`}
                    onClick={() => setRosterFilter('active')}
                  >
                    Active ({students.filter(s => s.active).length})
                  </button>
                  <button
                    className={`filter-pill ${rosterFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setRosterFilter('all')}
                  >
                    All ({students.length})
                  </button>
                </div>
              </div>
              <div className="search-box">
                <Search size={17} />
                <input placeholder="Find a student" value={query} onChange={e => setQuery(e.target.value)} />
                {query && (
                  <button className="icon-button" onClick={() => setQuery('')} aria-label="Clear search">
                    <X size={15} />
                  </button>
                )}
              </div>
              <div className="roster-grid">
                {filteredRoster.map(student => {
                  const rate = attendanceRate(
                    data,
                    student.id,
                    `${month}-01`,
                    monthEnd(month) < today ? monthEnd(month) : today,
                  );
                  return (
                    <button className="student-row" key={student.id} onClick={() => setSelectedStudentId(student.id)}>
                      <Avatar name={student.name} />
                      <span className="row-main">
                        <b>{student.name}</b>
                        <small>
                          {accountName(data, bankForMonth(student, month))} · {rate.present}/{rate.total} marked present
                          {!student.active ? ' · Archived' : ''}
                        </small>
                      </span>
                      <span className={`status ${!rate.total ? 'cancelled' : rate.percent >= 75 ? 'paid' : 'pending'}`}>
                        {rate.total ? `${rate.percent}%` : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </main>

      <footer className="mobile-footer">
        <button onClick={() => selectTab('home')} className={tab === 'home' ? 'active' : ''}>
          <Menu size={19} />
          Home
        </button>
        <button onClick={() => setAccountsOpen(true)} className={bank ? 'active' : ''}>
          <Wallet size={19} />
          Accounts
        </button>
        <button onClick={() => selectTab('attendance')} className={tab === 'attendance' ? 'active' : ''}>
          <CalendarDays size={19} />
          Attendance
        </button>
        <button onClick={() => setSettingsOpen(true)}>
          <Settings2 size={19} />
          Settings
        </button>
      </footer>

      {accountsOpen && (
        <Modal title="Choose account" onClose={() => setAccountsOpen(false)}>
          <div className="account-picker">
            {bankTabs.map((item, i) => {
              const b = (i + 1) as Bank;
              const count = students.filter(s => s.bank === b && s.active).length;
              return (
                <button
                  key={item}
                  className="account-choice"
                  onClick={() => {
                    selectTab(item);
                    setAccountsOpen(false);
                  }}
                >
                  <span className="account-number">{i + 1}</span>
                  <span className="account-choice-main">
                    <b>{accountName(data, b)}</b>
                    <small>{count} active students</small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {dialog === 'student' && (
        <StudentDialog
          data={data}
          initial={editingStudent}
          defaultBank={bank || 1}
          onClose={() => setDialog(null)}
          onSave={(student, classIds) => {
            commit(d => {
              let next: Data = {
                ...d,
                students: editingStudent
                  ? d.students.map(s => (s.id === student.id ? updateStudent(s, student) : s))
                  : [...d.students, student],
              };
              if (editingStudent?.active && !student.active) {
                next = archiveStudent(next, student.id);
              } else if (student.active) {
                next = assignStudentToClasses(next, student.id, classIds);
              }
              return next;
            });
            setDialog(null);
            say(editingStudent ? 'Student updated' : 'Student added');
          }}
        />
      )}

      {dialog === 'class' && (
        <ClassDialog
          data={data}
          initial={editingClass}
          accountNames={data.settings.accountNames}
          students={students.filter(s => s.active)}
          onClose={() => setDialog(null)}
          onSave={candidate => {
            const result = saveClassSchedule(data, editingClass, candidate);
            if (result.error || !result.data) {
              alert(result.error || 'Could not save class schedule');
              return;
            }
            const updatedData = result.data;
            commit(() => updatedData);
            setDialog(null);
            say(editingClass ? 'Class schedule updated' : 'Class added');
          }}
        />
      )}

      {dialog === 'payment' && (
        <PaymentDialog
          data={data}
          students={students}
          defaultBank={bank || 1}
          initialStudent={editingStudent || undefined}
          onClose={() => setDialog(null)}
          onSave={payment => {
            commit(d => ({ ...d, payments: [...d.payments, payment] }));
            setDialog(null);
            say('Payment recorded');
          }}
        />
      )}

      {selectedStudent && (
        <Modal title={selectedStudent.name} onClose={() => setSelectedStudentId(null)}>
          <div className="profile-head">
            <Avatar name={selectedStudent.name} large />
            <div>
              <h2>{selectedStudent.name}</h2>
              <p>
                {accountName(data, selectedStudent.bank)} · {selectedStudent.country || 'Country not set'}
                {!selectedStudent.active ? ' · Archived' : ''}
              </p>
            </div>
          </div>
          <div className="profile-stats">
            <div>
              <small>Fee · {monthLabel(month)}</small>
              <strong>{amount(feeForMonth(selectedStudent, month).fee, feeForMonth(selectedStudent, month).currency)}</strong>
              <span>per {feeForMonth(selectedStudent, month).frequency === 'monthly' ? 'month' : 'class'}</span>
            </div>
            <div>
              <small>Pending this month</small>
              <strong>
                {amount(pendingForStudent(data, selectedStudent, month), feeForMonth(selectedStudent, month).currency)}
              </strong>
            </div>
            <div>
              <small>Attendance this month</small>
              <strong>{selectedStudentRate?.total ? `${selectedStudentRate.percent}%` : '—'}</strong>
              <span>
                {selectedStudentRate?.present || 0} of {selectedStudentRate?.total || 0} marked
              </span>
            </div>
          </div>

          {selectedStudentClasses.length > 0 && (
            <div className="chip-row">
              {selectedStudentClasses.map(c => (
                <span className="info-chip" key={c.id}>
                  {c.title} · {c.oneOffDate || c.days.map(d => weekdays[d]).join('/')} {timeLabel(c.start)}
                </span>
              ))}
            </div>
          )}

          {selectedStudent.phone && (
            <div className="contact-actions">
              <a className="outline contact-btn" href={`tel:${selectedStudent.phone}`}>
                <Phone size={15} /> Call {selectedStudent.phone}
              </a>
              {(() => {
                const pendingNow = pendingForStudent(data, selectedStudent, month);
                const cur = feeForMonth(selectedStudent, month).currency;
                const msg =
                  pendingNow > 0
                    ? `Namaskaram ${selectedStudent.name}, gentle reminder regarding mridangam class fees of ${amount(pendingNow, cur)} for ${monthLabel(month)}.`
                    : `Namaskaram ${selectedStudent.name}`;
                const wa = whatsappUrl(selectedStudent.phone, selectedStudent.country, msg);
                return wa ? (
                  <a className="outline contact-btn wa" href={wa} target="_blank" rel="noopener noreferrer">
                    <MessageCircle size={15} /> WhatsApp
                  </a>
                ) : null;
              })()}
            </div>
          )}

          {selectedStudent.notes && <p className="detail-line">{selectedStudent.notes}</p>}

          <div className="button-row">
            <button
              className="primary"
              onClick={() => {
                const target = selectedStudent;
                setSelectedStudentId(null);
                openDialog('payment', target);
              }}
            >
              Record payment
            </button>
            <button
              className="outline"
              onClick={() => {
                const target = selectedStudent;
                setSelectedStudentId(null);
                openDialog('student', target);
              }}
            >
              Edit student
            </button>
            {selectedStudent.active ? (
              <button
                className="outline danger"
                onClick={() => {
                  const target = selectedStudent;
                  const hasHistory =
                    data.payments.some(p => p.studentId === target.id) ||
                    Object.values(data.sessions).some(r => target.id in r.attendance);
                  if (
                    !confirm(
                      hasHistory
                        ? `Archive ${target.name}? Payment and attendance history will be kept.`
                        : `Delete ${target.name}? This removes the student from future classes.`,
                    )
                  )
                    return;
                  commit(d =>
                    hasHistory
                      ? archiveStudent(d, target.id)
                      : {
                          ...d,
                          students: d.students.filter(s => s.id !== target.id),
                          classes: d.classes.map(c => ({
                            ...c,
                            studentIds: c.studentIds.filter(studentId => studentId !== target.id),
                          })),
                        },
                  );
                  setSelectedStudentId(null);
                  say(hasHistory ? 'Student archived' : 'Student deleted');
                }}
              >
                {data.payments.some(p => p.studentId === selectedStudent.id) ||
                Object.values(data.sessions).some(r => selectedStudent.id in r.attendance)
                  ? 'Archive student'
                  : 'Delete student'}
              </button>
            ) : (
              <button
                className="outline"
                onClick={() => {
                  const target = selectedStudent;
                  commit(d => ({
                    ...d,
                    students: d.students.map(s => (s.id === target.id ? updateStudent(s, { ...s, active: true }) : s)),
                  }));
                  say('Student restored');
                }}
              >
                Restore student
              </button>
            )}
          </div>

          <h3>Payment history</h3>
          {selectedStudentPayments.length ? (
            selectedStudentPayments.map(payment => (
              <div className="payment-detail" key={payment.id}>
                <PaymentRow payment={payment} student={selectedStudent} bankLabel={accountName(data, payment.bank)} />
                {!payment.voidedAt && (
                  <button
                    className="icon-button danger"
                    title="Void payment"
                    onClick={() => {
                      const reason = prompt('Reason for voiding this payment');
                      if (reason?.trim()) {
                        commit(d => ({
                          ...d,
                          payments: d.payments.map(p =>
                            p.id === payment.id ? { ...p, voidedAt: new Date().toISOString(), voidReason: reason.trim() } : p,
                          ),
                        }));
                        say('Payment voided');
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))
          ) : (
            <p className="muted">No payments recorded yet.</p>
          )}
        </Modal>
      )}

      {settingsOpen && (
        <SettingsModal
          data={data}
          onClose={() => setSettingsOpen(false)}
          onChange={settings =>
            commit(d => ({ ...d, settings: { ...d.settings, ...settings } }))
          }
          onExport={async () => {
            await saveChain.current;
            const backup = await exportVault(dataRef.current || data);
            download(
              `mridangam-backup-${today}.json`,
              new Blob([backup.json], { type: 'application/json' }),
            );
            setRecoveryKey(backup.recoveryKey);
            say('Backup downloaded. Save its recovery key separately.');
          }}
          onRestore={async (text, key) => {
            const result = await restoreVault(text, key);
            dataRef.current = result.data;
            keyRef.current = result.key;
            setData(result.data);
            setSettingsOpen(false);
            say('Backup restored');
          }}
          onExcel={exportExcelReport}
          onEnablePush={async mergedData => {
            await enablePush(mergedData);
            await performSync(mergedData);
            say('Push enabled and reminders synced');
          }}
          onSync={async mergedData => {
            const count = await performSync(mergedData);
            say(`${count} reminders synced`);
          }}
          onTestPush={async mergedData => {
            const milliseconds = await testPush(mergedData);
            say(`Test notification sent · crypto ${milliseconds?.toFixed(1) || '?'} ms wall time`);
          }}
          onRequestReset={() => {
            setSettingsOpen(false);
            setResetStep(1);
          }}
        />
      )}

      {resetStep > 0 && (
        <Modal
          title={resetStep === 1 ? 'Warning 1 of 2 — Reset studio' : 'Warning 2 of 2 — Final confirmation'}
          onClose={() => setResetStep(0)}
        >
          <div className="danger-box">
            <AlertTriangle size={22} />
            <div>
              {resetStep === 1 ? (
                <p>
                  Are you sure you want to delete all studio data on this device? Every student, class schedule, attendance
                  record, and payment entry will be removed.
                </p>
              ) : (
                <p>
                  <strong>Final warning:</strong> This permanently deletes all data from this browser/device and cannot be
                  undone unless you already saved an encrypted backup and its recovery key.
                </p>
              )}
            </div>
          </div>
          <div className="modal-actions">
            <button type="button" className="outline" onClick={() => setResetStep(0)}>
              Cancel
            </button>
            {resetStep === 1 ? (
              <button type="button" className="danger-btn" onClick={() => setResetStep(2)}>
                Continue
              </button>
            ) : (
              <button type="button" className="danger-btn" onClick={() => exitToSetup()}>
                Yes, delete everything
              </button>
            )}
          </div>
        </Modal>
      )}

      {recoveryKey && (
        <Modal title="Backup recovery key" onClose={() => setRecoveryKey('')}>
          <p>Copy this key and keep it separately from the encrypted backup. You need both files to restore on a new phone.</p>
          <textarea readOnly value={recoveryKey} rows={3} onFocus={e => e.currentTarget.select()} />
          <div className="modal-actions">
            <button className="primary" onClick={() => setRecoveryKey('')}>
              I saved the key
            </button>
          </div>
        </Modal>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, icon, tone }: { label: string; value: string; icon: React.ReactNode; tone: string }) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone}`}>{icon}</div>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return <span className={`avatar ${large ? 'large' : ''}`}>{initials(name)}</span>;
}

function Empty({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return (
    <div className="empty">
      <div>{icon}</div>
      <b>{title}</b>
      <p>{description}</p>
    </div>
  );
}

function ClassRow({ item, students, onOpen }: { item: Occurrence; students: Student[]; onOpen: () => void }) {
  const activeIds = item.template.studentIds.filter(s => students.some(st => st.id === s && st.active));
  const total = activeIds.length || item.template.studentIds.length;
  const marked = (activeIds.length ? activeIds : item.template.studentIds).filter(s => item.record?.attendance[s]).length;
  const cancelled = item.record?.status === 'cancelled';
  return (
    <button className="class-row" onClick={onOpen}>
      <span className="class-time">{timeLabel(item.start)}</span>
      <span className="row-main">
        <b>{item.template.title}</b>
        <small>
          {timeLabel(item.start)} – {timeLabel(item.end)} · {total} {total === 1 ? 'student' : 'students'}
        </small>
      </span>
      <span className={`status ${cancelled ? 'cancelled' : marked === total && total > 0 ? 'paid' : 'pending'}`}>
        {cancelled ? 'No class' : marked === total && total > 0 ? 'Done' : `${marked}/${total}`}
      </span>
    </button>
  );
}

function PaymentRow({ payment, student, bankLabel }: { payment: Payment; student?: Student; bankLabel: string }) {
  return (
    <div className="student-row payment-row">
      <span className="payment-icon">
        <Wallet size={18} />
      </span>
      <span className="row-main">
        <b>{student?.name || 'Archived student'}</b>
        <small>
          {new Date(`${payment.date}T12:00:00`).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}{' '}
          · {bankLabel} · For {paymentBillingMonth(payment)}
          {payment.note ? ` · ${payment.note}` : ''}
          {payment.voidedAt ? ` · Voided: ${payment.voidReason || 'No reason'}` : ''}
        </small>
      </span>
      <strong className={payment.voidedAt ? 'voided' : ''}>{amount(payment.amount, payment.currency)}</strong>
    </div>
  );
}

function Calendar({
  data,
  month,
  selected,
  onSelect,
}: {
  data: Data;
  month: string;
  selected: string;
  onSelect: (date: string) => void;
}) {
  const first = parseDate(`${month}-01`);
  const offset = first.getDay();
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: offset + count }, (_, i) => i - offset + 1);
  return (
    <div className="calendar">
      <div className="calendar-labels">
        {weekdays.map(day => (
          <span key={day}>{day[0]}</span>
        ))}
      </div>
      <div className="calendar-days">
        {days.map((day, i) =>
          day <= 0 ? (
            <span key={`blank${i}`} />
          ) : (
            <button
              key={day}
              className={`${selected === `${month}-${String(day).padStart(2, '0')}` ? 'selected' : ''} ${
                isoDate() === `${month}-${String(day).padStart(2, '0')}` ? 'today' : ''
              }`}
              onClick={() => onSelect(`${month}-${String(day).padStart(2, '0')}`)}
            >
              <span>{day}</span>
              {occurrencesOn(data, `${month}-${String(day).padStart(2, '0')}`).some(
                x => x.record?.status !== 'cancelled',
              ) && <i />}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

function SessionCard({
  item,
  data,
  onMark,
  onMarkAll,
  onSaveAttendance,
  onCancel,
  onReschedule,
}: {
  item: Occurrence;
  data: Data;
  onMark: (studentId: string, status: 'present' | 'absent' | null) => void;
  onMarkAll: (status: 'present' | 'absent' | null) => void;
  onSaveAttendance: () => void;
  onCancel: () => void;
  onReschedule: (date: string, start: string, end: string) => boolean;
}) {
  const [moving, setMoving] = useState(false);
  const [newDate, setNewDate] = useState(item.date);
  const [newStart, setNewStart] = useState(item.start);
  const [newEnd, setNewEnd] = useState(item.end);

  useEffect(() => {
    setNewDate(item.date);
    setNewStart(item.start);
    setNewEnd(item.end);
  }, [item.date, item.start, item.end]);

  const cancelled = item.record?.status === 'cancelled';
  const visibleStudents = item.template.studentIds
    .map(studentId => data.students.find(s => s.id === studentId))
    .filter((s): s is Student => Boolean(s && (s.active || item.record?.attendance[s.id])));
  const activeCount = visibleStudents.filter(s => s.active).length;
  const markedActive = visibleStudents.filter(s => s.active && item.record?.attendance[s.id]).length;
  const anyMarked = visibleStudents.some(s => item.record?.attendance[s.id]);
  const allPresent = activeCount > 0 && visibleStudents.filter(s => s.active).every(s => item.record?.attendance[s.id] === 'present');
  const dur = durationLabel(item.start, item.end);

  return (
    <div className={`session-card ${cancelled ? 'is-cancelled' : ''}`}>
      <div className="session-header">
        <div>
          <span className="session-time">
            <Clock3 size={15} />
            {timeLabel(item.start)} – {timeLabel(item.end)}
            {dur ? ` · ${dur}` : ''}
          </span>
          <h3>{item.template.title}</h3>
          <small>
            {cancelled
              ? 'No class — excluded from attendance % and reminders'
              : `${markedActive}/${activeCount} marked`}
            {item.record?.newDate ? ` · Rescheduled from ${item.id.split('|')[1]}` : ''}
          </small>
        </div>
        <span className={`status ${cancelled ? 'cancelled' : markedActive === activeCount && activeCount > 0 ? 'paid' : 'pending'}`}>
          {cancelled ? 'No class' : markedActive === activeCount && activeCount > 0 ? 'Done' : 'Pending'}
        </span>
      </div>

      {!cancelled && (
        <div className="quick-bar">
          <button
            className={`quick-present ${allPresent ? 'is-done' : ''}`}
            disabled={!activeCount}
            onClick={() => onMarkAll('present')}
          >
            <CheckCheck size={15} /> Mark all present
          </button>
          <button className="quick-noclass" onClick={onCancel}>
            <Ban size={14} /> No class
          </button>
          {anyMarked && (
            <button className="text-button" onClick={() => onMarkAll(null)}>
              Clear
            </button>
          )}
        </div>
      )}

      {!cancelled &&
        visibleStudents.map(student => {
          const status = item.record?.attendance[student.id];
          return (
            <div className="attendance-row" key={student.id}>
              <span>
                <Avatar name={student.name} />
                <b>{student.name}</b>
              </span>
              <div className="attendance-buttons">
                <button
                  className={status === 'present' ? 'present active' : 'present'}
                  onClick={() => onMark(student.id, status === 'present' ? null : 'present')}
                >
                  Present
                </button>
                <button
                  className={status === 'absent' ? 'absent active' : 'absent'}
                  onClick={() => onMark(student.id, status === 'absent' ? null : 'absent')}
                >
                  Absent
                </button>
              </div>
            </div>
          );
        })}

      <div className="session-actions">
        {cancelled ? (
          <button className="outline compact-btn" onClick={onCancel}>
            Restore class
          </button>
        ) : (
          <div className="mini-actions">
            <button className="primary compact-btn" onClick={onSaveAttendance}>
              <Check size={14} /> Save attendance
            </button>
            <button className="text-button" disabled={!activeCount} onClick={() => onMarkAll('absent')}>
              Mark all absent
            </button>
          </div>
        )}
        <button className="text-button" onClick={() => setMoving(!moving)}>
          {moving ? 'Close' : 'Reschedule'}
        </button>
      </div>

      {moving && (
        <form
          className="reschedule"
          onSubmit={e => {
            e.preventDefault();
            if (newEnd <= newStart) {
              alert('End time must be after start time');
              return;
            }
            if (onReschedule(newDate, newStart, newEnd)) setMoving(false);
          }}
        >
          <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)} required />
          <input type="time" value={newStart} onChange={e => setNewStart(e.target.value)} required />
          <input type="time" value={newEnd} onChange={e => setNewEnd(e.target.value)} required />
          <button className="primary">Save</button>
        </form>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-title">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="form-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function StudentDialog({
  data,
  initial,
  defaultBank,
  onClose,
  onSave,
}: {
  data: Data;
  initial: Student | null;
  defaultBank: Bank;
  onClose: () => void;
  onSave: (student: Student, classIds: string[]) => void;
}) {
  const [value, setValue] = useState<Student>(
    initial || {
      id: id(),
      name: '',
      phone: '',
      country: 'India',
      bank: defaultBank,
      fee: 0,
      currency: 'INR',
      frequency: 'monthly',
      joined: isoDate(),
      active: true,
      notes: '',
    },
  );
  const [feeText, setFeeText] = useState(initial ? String(initial.fee) : '');
  const activeClasses = data.classes.filter(c => c.active);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>(() =>
    initial ? activeClasses.filter(c => c.studentIds.includes(initial.id)).map(c => c.id) : [],
  );

  const change = <K extends keyof Student>(key: K, next: Student[K]) => setValue(v => ({ ...v, [key]: next }));

  return (
    <Modal title={initial ? 'Edit student' : 'Add student'} onClose={onClose}>
      <form
        onSubmit={event => {
          event.preventDefault();
          const parsedFee = feeText.trim() === '' ? 0 : Number(feeText);
          if (!value.name.trim() || !validMoney(parsedFee)) {
            alert('Enter a name and a valid fee amount (up to 2 decimals)');
            return;
          }
          onSave({ ...value, name: value.name.trim(), fee: parsedFee, currency: value.currency.toUpperCase() }, selectedClassIds);
        }}
      >
        <div className="form-grid">
          <Field label="Full name">
            <input value={value.name} onChange={e => change('name', e.target.value)} required autoFocus placeholder="Student name" />
          </Field>
          <Field label="Phone / WhatsApp">
            <input type="tel" value={value.phone} onChange={e => change('phone', e.target.value)} placeholder="+91 98765 43210" />
          </Field>
          <Field label="Country">
            <input
              list="country-suggestions"
              value={value.country}
              onChange={e => change('country', e.target.value)}
              placeholder="India"
            />
            <datalist id="country-suggestions">
              {countriesList.map(c => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Assigned account">
            <select value={value.bank} onChange={e => change('bank', Number(e.target.value) as Bank)}>
              {([1, 2, 3, 4, 5] as Bank[]).map(bank => (
                <option key={bank} value={bank}>
                  {accountName(data, bank)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Fee amount">
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={feeText}
              onChange={e => setFeeText(e.target.value)}
              placeholder="e.g. 2000"
              required
            />
          </Field>
          <Field label="Currency">
            <select value={value.currency} onChange={e => change('currency', e.target.value)}>
              {currenciesList.map(currency => (
                <option key={currency}>{currency}</option>
              ))}
            </select>
          </Field>
          <Field label="Payment frequency">
            <select value={value.frequency} onChange={e => change('frequency', e.target.value as Student['frequency'])}>
              <option value="monthly">Monthly</option>
              <option value="per-class">Per class</option>
            </select>
          </Field>
          <Field label="Joined on">
            <input type="date" value={value.joined} onChange={e => change('joined', e.target.value)} required />
          </Field>
        </div>
        {activeClasses.length > 0 && value.active && (
          <div className="form-field">
            <span>Assign to classes (optional)</span>
            <div className="student-picker">
              {activeClasses.map(c => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={selectedClassIds.includes(c.id)}
                    onChange={() =>
                      setSelectedClassIds(prev => (prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id]))
                    }
                  />
                  <span>{c.title}</span>
                  <small>
                    {c.oneOffDate || c.days.map(d => weekdays[d]).join(', ')} · {timeLabel(c.start)}
                  </small>
                </label>
              ))}
            </div>
          </div>
        )}
        <Field label="Notes">
          <textarea value={value.notes} onChange={e => change('notes', e.target.value)} placeholder="Optional notes" rows={2} />
        </Field>
        <label className="checkbox-line">
          <input type="checkbox" checked={value.active} onChange={e => change('active', e.target.checked)} /> Active student
        </label>
        <p className="help">Fee and account changes apply from this month. Earlier months keep their recorded terms.</p>
        <div className="modal-actions">
          <button type="button" className="outline" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">{initial ? 'Save changes' : 'Add student'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ClassDialog({
  data,
  initial,
  accountNames,
  students,
  onClose,
  onSave,
}: {
  data: Data;
  initial: ClassTemplate | null;
  accountNames: Data['settings']['accountNames'];
  students: Student[];
  onClose: () => void;
  onSave: (item: ClassTemplate) => void;
}) {
  const todayStr = isoDate();
  const hasTodayMarked = Boolean(
    initial && Object.keys(data.sessions[`${initial.id}|${todayStr}`]?.attendance || {}).length > 0,
  );
  const [title, setTitle] = useState(initial?.title || '');
  const [days, setDays] = useState<number[]>(initial?.days || []);
  const [start, setStart] = useState(initial?.start || '18:30');
  const [end, setEnd] = useState(initial?.end || '20:30');
  const [oneOff, setOneOff] = useState(Boolean(initial?.oneOffDate));
  const [date, setDate] = useState(initial?.oneOffDate || todayStr);
  const [effectiveOn, setEffectiveOn] = useState(
    initial ? (hasTodayMarked ? addDays(todayStr, 1) : todayStr) : todayStr,
  );
  const [ids, setIds] = useState<string[]>(
    initial?.studentIds.filter(studentId => students.some(s => s.id === studentId)) || [],
  );

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter(x => x !== value) : [...list, value];
  const dur = durationLabel(start, end);

  return (
    <Modal title={initial ? 'Edit class schedule' : 'Add class'} onClose={onClose}>
      <form
        onSubmit={event => {
          event.preventDefault();
          if (end <= start) {
            alert('End time must be later than start time');
            return;
          }
          if (!oneOff && !days.length) {
            alert('Choose at least one weekday');
            return;
          }
          if (!ids.length) {
            alert('Select at least one student');
            return;
          }
          onSave({
            id: id(),
            title: title.trim(),
            days: oneOff ? [] : [...days].sort(),
            oneOffDate: oneOff ? date : undefined,
            startsOn: oneOff ? date : effectiveOn,
            start,
            end,
            studentIds: ids,
            active: true,
          });
        }}
      >
        <Field label="Class name">
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Evening batch" required autoFocus />
        </Field>
        <label className="checkbox-line">
          <input type="checkbox" checked={oneOff} onChange={e => setOneOff(e.target.checked)} /> One-time class
        </label>
        {oneOff ? (
          <Field label="Date">
            <input type="date" value={date} onChange={e => setDate(e.target.value)} required />
          </Field>
        ) : (
          <>
            <Field label={initial ? 'Use new schedule from' : 'Start date'}>
              <input type="date" value={effectiveOn} onChange={e => setEffectiveOn(e.target.value)} required />
            </Field>
            <div className="form-field">
              <span>Repeats on</span>
              <div className="weekday-picker">
                {fullDay.map((name, index) => (
                  <button
                    type="button"
                    className={days.includes(index) ? 'active' : ''}
                    key={name}
                    title={name}
                    onClick={() => setDays(d => (d.includes(index) ? d.filter(n => n !== index) : [...d, index]))}
                  >
                    {name.slice(0, 2)}
                  </button>
                ))}
              </div>
              <div className="preset-chips">
                <button type="button" onClick={() => setDays([1, 3, 5])}>
                  M / W / F
                </button>
                <button type="button" onClick={() => setDays([2, 4, 6])}>
                  T / T / S
                </button>
                <button type="button" onClick={() => setDays([1, 2, 3, 4, 5])}>
                  Weekdays
                </button>
                <button type="button" onClick={() => setDays([0, 6])}>
                  Weekends
                </button>
              </div>
            </div>
          </>
        )}
        <div className="form-grid">
          <Field label="Starts">
            <input type="time" value={start} onChange={e => setStart(e.target.value)} required />
          </Field>
          <Field label={`Ends${dur ? ` (${dur})` : ''}`}>
            <input type="time" value={end} onChange={e => setEnd(e.target.value)} required />
          </Field>
        </div>
        <div className="form-field">
          <span>
            Students ({ids.length} selected)
            {students.length > 0 && (
              <>
                {' · '}
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => setIds(ids.length === students.length ? [] : students.map(s => s.id))}
                >
                  {ids.length === students.length ? 'Clear all' : 'Select all'}
                </button>
              </>
            )}
          </span>
          <div className="student-picker">
            {students.map(student => (
              <label key={student.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(student.id)}
                  onChange={() => setIds(toggle(ids, student.id))}
                />
                <Avatar name={student.name} />
                <span>{student.name}</span>
                <small>{accountNames?.[student.bank - 1] || `BankAcc${student.bank}`}</small>
              </label>
            ))}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="outline" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">{initial ? 'Save new schedule' : 'Add class'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PaymentDialog({
  data,
  students,
  defaultBank,
  initialStudent,
  onClose,
  onSave,
}: {
  data: Data;
  students: Student[];
  defaultBank: Bank;
  initialStudent?: Student;
  onClose: () => void;
  onSave: (payment: Payment) => void;
}) {
  const available = students.filter(s => s.active && s.bank === defaultBank);
  const first = initialStudent || available[0] || students.find(s => s.active) || students[0];
  const initialDate = isoDate();
  const initialMonth = monthKey(initialDate);
  const initialPending = first ? pendingForStudent(data, first, initialMonth) : 0;
  const initialAmount = initialPending > 0 ? initialPending : first ? feeForMonth(first, initialMonth).fee : 0;

  const [studentId, setStudentId] = useState(first?.id || '');
  const [amountText, setAmountText] = useState(initialAmount ? String(initialAmount) : '');
  const [bank, setBank] = useState<Bank>(first?.bank || defaultBank);
  const [date, setDate] = useState(initialDate);
  const [billingMonth, setBillingMonth] = useState(initialMonth);
  const [billingTouched, setBillingTouched] = useState(false);
  const [note, setNote] = useState('');

  const student = students.find(s => s.id === studentId);
  const terms = student ? feeForMonth(student, billingMonth) : null;
  const due = student ? dueForStudent(data, student, billingMonth) : 0;
  const paid = student && terms ? paidForStudent(data, student.id, billingMonth, terms.currency) : 0;
  const remaining = student ? pendingForStudent(data, student, billingMonth) : 0;

  const syncAmountFor = (target: Student | undefined, targetMonth: string) => {
    if (!target) return;
    const rem = pendingForStudent(data, target, targetMonth);
    const feeAmt = feeForMonth(target, targetMonth).fee;
    const suggested = rem > 0 ? rem : feeAmt;
    setAmountText(suggested ? String(suggested) : '');
  };

  return (
    <Modal title="Record payment" onClose={onClose}>
      <form
        onSubmit={event => {
          event.preventDefault();
          const parsed = Number(amountText);
          if (!student || !validMoney(parsed) || parsed <= 0) {
            alert('Select a student and enter a positive amount with at most two decimal places');
            return;
          }
          onSave({
            id: id(),
            studentId,
            amount: parsed,
            currency: terms!.currency,
            bank,
            date,
            billingMonth,
            note: note.trim(),
          });
        }}
      >
        <Field label="Student">
          <select
            value={studentId}
            onChange={e => {
              const nextId = e.target.value;
              setStudentId(nextId);
              const next = students.find(s => s.id === nextId);
              if (next) {
                setBank(bankForMonth(next, billingMonth));
                syncAmountFor(next, billingMonth);
              }
            }}
            required
          >
            {students.map(s => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? '' : ' (archived)'} · {accountName(data, s.bank)}
              </option>
            ))}
          </select>
        </Field>

        {student && terms && (
          <div className="balance-summary">
            <span>Due: {amount(due, terms.currency)}</span>
            <span>Paid: {amount(paid, terms.currency)}</span>
            <strong>Remaining: {amount(remaining, terms.currency)}</strong>
          </div>
        )}

        <div className="form-grid">
          <Field label={`Amount${terms ? ` (${terms.currency})` : ''}`}>
            <input
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              value={amountText}
              onChange={e => setAmountText(e.target.value)}
              placeholder="0.00"
              required
            />
          </Field>
          <Field label="Received in">
            <select value={bank} onChange={e => setBank(Number(e.target.value) as Bank)}>
              {([1, 2, 3, 4, 5] as Bank[]).map(b => (
                <option value={b} key={b}>
                  {accountName(data, b)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Payment date">
            <input
              type="date"
              value={date}
              onChange={e => {
                const nextDate = e.target.value;
                setDate(nextDate);
                if (!billingTouched && nextDate.length >= 7) {
                  const nextMonth = monthKey(nextDate);
                  setBillingMonth(nextMonth);
                  syncAmountFor(student, nextMonth);
                }
              }}
              required
            />
          </Field>
          <Field label="Fee month">
            <input
              type="month"
              value={billingMonth}
              onChange={e => {
                const nextMonth = e.target.value;
                setBillingMonth(nextMonth);
                setBillingTouched(true);
                syncAmountFor(student, nextMonth);
              }}
              required
            />
          </Field>
        </div>

        {terms && (remaining > 0 || terms.fee > 0) && (
          <div className="preset-chips">
            {remaining > 0 && (
              <button type="button" onClick={() => setAmountText(String(remaining))}>
                Pending ({amount(remaining, terms.currency)})
              </button>
            )}
            {terms.fee > 0 && terms.fee !== remaining && (
              <button type="button" onClick={() => setAmountText(String(terms.fee))}>
                Full fee ({amount(terms.fee, terms.currency)})
              </button>
            )}
          </div>
        )}

        <Field label="Method / note">
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="UPI, transfer, cash…" />
        </Field>
        <div className="preset-chips">
          {['UPI', 'Bank transfer', 'Cash'].map(method => (
            <button key={method} type="button" onClick={() => setNote(method)}>
              {method}
            </button>
          ))}
        </div>

        <p className="help">
          Payment date determines income for the receiving account. Fee month determines which month’s balance it pays,
          including advance payments.
        </p>
        <div className="modal-actions">
          <button type="button" className="outline" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">Save payment</button>
        </div>
      </form>
    </Modal>
  );
}

function RestoreButton({ onRestore }: { onRestore: (json: string, password: string) => Promise<void> }) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  return (
    <>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={async event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (!selected) return;
          const password = prompt('Paste the backup recovery key');
          if (password === null) return;
          if (!confirm('Restoring replaces the vault on this device. Continue?')) return;
          try {
            await onRestore(await selected.text(), password);
            setError('');
          } catch {
            setError('Could not restore. Check the file and recovery key.');
          }
        }}
      />
      <button className="subtle full" onClick={() => file.current?.click()}>
        Restore encrypted backup
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}

function SettingsModal({
  data,
  onClose,
  onChange,
  onExport,
  onRestore,
  onExcel,
  onEnablePush,
  onSync,
  onTestPush,
  onRequestReset,
}: {
  data: Data;
  onClose: () => void;
  onChange: (settings: Partial<Data['settings']>) => void;
  onExport: () => Promise<void>;
  onRestore: (json: string, key: string) => Promise<void>;
  onExcel: () => Promise<void>;
  onEnablePush: (mergedData: Data) => Promise<void>;
  onSync: (mergedData: Data) => Promise<void>;
  onTestPush: (mergedData: Data) => Promise<void>;
  onRequestReset: () => void;
}) {
  const [settings, setSettings] = useState<Data['settings']>(() => ({
    ...data.settings,
    reminderAfterDelayMinutes: data.settings.reminderAfterDelayMinutes ?? 0,
    reminderWindowMinutes: data.settings.reminderWindowMinutes ?? 120,
  }));
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState(false);

  const mergedData: Data = { ...data, settings };
  const scheduledCount = reminderTimes(mergedData).length;
  const queuedCount = data.pendingCancellations?.length || 0;

  const startValue =
    (settings.reminderStartMode || 'at-start') === 'at-start'
      ? 'start:0'
      : `end:${settings.reminderAfterDelayMinutes || 0}`;

  const setStartChoice = (choice: string) => {
    const [mode, raw] = choice.split(':');
    const mins = Number(raw) || 0;
    if (mode === 'start') {
      setSettings({ ...settings, reminderStartMode: 'at-start', reminderLeadMinutes: 0, reminderAfterDelayMinutes: 0 });
    } else {
      setSettings({ ...settings, reminderStartMode: 'after-end', reminderLeadMinutes: 0, reminderAfterDelayMinutes: mins });
    }
  };

  const run = async (action: () => Promise<void>) => {
    setWorking(true);
    setMessage('');
    try {
      await action();
      setMessage('Done.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Action failed');
    } finally {
      setWorking(false);
    }
  };

  const saveAndRun = async (action: (nextData: Data) => Promise<void>) => {
    onChange(settings);
    await run(() => action(mergedData));
  };

  return (
    <Modal title="Settings & data" onClose={onClose}>
      <div className="settings-section">
        <h3>
          <ShieldCheck size={18} /> Privacy and backup
        </h3>
        <p>
          All student and payment data stays encrypted on this iPhone. Export a backup regularly and keep its recovery key
          separately.
        </p>
        <div className="settings-buttons">
          <button className="outline" onClick={() => run(onExport)} disabled={working}>
            <Download size={17} /> Export encrypted backup
          </button>
          <button className="outline" onClick={() => run(onExcel)} disabled={working}>
            <FileSpreadsheet size={17} /> Export Excel report
          </button>
        </div>
        <RestoreButton onRestore={onRestore} />
        <p className="help">The Excel file is unencrypted. Store it privately.</p>
      </div>

      <div className="settings-section">
        <h3>
          <Wallet size={18} /> Account names
        </h3>
        <div className="form-grid">
          {([1, 2, 3, 4, 5] as Bank[]).map(bank => (
            <Field key={bank} label={`Account ${bank}`}>
              <input
                maxLength={32}
                value={settings.accountNames?.[bank - 1] ?? `BankAcc${bank}`}
                onChange={e => {
                  const names = [
                    ...(settings.accountNames || ['BankAcc1', 'BankAcc2', 'BankAcc3', 'BankAcc4', 'BankAcc5']),
                  ] as NonNullable<Data['settings']['accountNames']>;
                  names[bank - 1] = e.target.value;
                  setSettings({ ...settings, accountNames: names });
                }}
              />
            </Field>
          ))}
        </div>
      </div>

      <div className="settings-section">
        <h3>
          <Clock3 size={18} /> After-class attendance reminders
        </h3>
        <div className="form-grid">
          <Field label="When to start">
            <select value={startValue} onChange={e => setStartChoice(e.target.value)}>
              <option value="start:0">As soon as class starts (recommended)</option>
              <option value="end:0">Right when class ends</option>
              <option value="end:15">15 min after class ends</option>
              <option value="end:30">30 min after class ends</option>
            </select>
          </Field>
          <Field label="Repeat every">
            <select
              value={settings.reminderRepeatMinutes}
              onChange={e => setSettings({ ...settings, reminderRepeatMinutes: Number(e.target.value) })}
            >
              <option value="2">2 minutes (default)</option>
              <option value="5">5 minutes</option>
              <option value="10">10 minutes</option>
              <option value="15">15 minutes</option>
              <option value="20">20 minutes</option>
            </select>
          </Field>
          <Field label="Keep reminding for">
            <select
              value={settings.reminderWindowMinutes ?? 120}
              onChange={e => setSettings({ ...settings, reminderWindowMinutes: Number(e.target.value) })}
            >
              <option value="60">1 hour after class</option>
              <option value="120">2 hours after class</option>
              <option value="180">3 hours after class</option>
            </select>
          </Field>
        </div>
        <p className="help">
          Reminders start as soon as class begins (Reminder 1 to X) and repeat until attendance is saved or you tap{' '}
          <b>No class</b>. The Cloudflare Worker checks every minute.
        </p>
      </div>

      <div className="settings-section">
        <h3>
          <RefreshCw size={18} /> Closed-app iPhone push
        </h3>
        <p>
          1. <b>iPhone:</b> Open in Safari → Share → <b>Add to Home Screen</b>.<br />
          &nbsp;&nbsp;&nbsp;<b>Android:</b> Open in Chrome → <b>⋮</b> → <b>Add to Home screen</b> → <b>Install</b>.<br />
          2. Open the installed app, paste the setup token below, tap <b>Enable notifications</b>, and tap <b>Allow</b>.<br />
          3. Tap <b>Send test notification</b> and lock your phone to verify.
        </p>
        <Field label="Owner setup token">
          <input
            type="password"
            value={settings.pushToken}
            onChange={e => setSettings({ ...settings, pushToken: e.target.value })}
            autoComplete="off"
            placeholder="Paste ADMIN_TOKEN"
          />
        </Field>
        <p className="help">
          Status: {scheduledCount} reminders queued for the next 30 days
          {queuedCount ? ` · ${queuedCount} cancellations waiting to sync` : ''}.
        </p>
        <div className="settings-buttons">
          <button
            className="primary"
            onClick={() => {
              onChange(settings);
              setMessage('Settings saved.');
            }}
          >
            Save settings
          </button>
          <button className="outline" onClick={() => saveAndRun(onEnablePush)} disabled={working}>
            Enable notifications
          </button>
          <button className="outline" onClick={() => saveAndRun(onSync)} disabled={working}>
            Sync reminders
          </button>
          <button className="outline" onClick={() => saveAndRun(onTestPush)} disabled={working}>
            Send test notification
          </button>
        </div>
        {message && <p className="settings-message">{message}</p>}
        <p className="help">
          No student names or fee details ever leave your phone. Notifications need internet and can be silenced by iOS Focus
          mode.
        </p>
      </div>

      <div className="settings-section">
        <h3>
          <AlertTriangle size={18} /> Reset studio
        </h3>
        <p>Delete all students, classes, attendance, and payment records on this device and return to the start screen.</p>
        <button className="outline danger" onClick={onRequestReset} disabled={working}>
          <Trash2 size={16} /> Reset studio (delete all data)
        </button>
      </div>

      <div className="settings-section">
        <h3>
          <CircleHelp size={18} /> About
        </h3>
        <p>One-owner PWA · local encrypted vault · no student data sent to Cloudflare. Keep your iPhone screen lock enabled.</p>
      </div>
      {message && <p className="settings-message">{message}</p>}
    </Modal>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
