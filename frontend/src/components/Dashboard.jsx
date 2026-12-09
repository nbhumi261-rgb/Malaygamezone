import React, { useState, useEffect, useRef } from 'react';
import { Play, Square, Activity, DollarSign, Clock, Users, Wallet, Gamepad2, Plus, Trash2, Coffee, Edit2, Pause, Download, FileText, FileSpreadsheet, Calendar, CalendarRange, ChevronDown, ChevronRight, Printer } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import PlayerCenter from './PlayerCenter';
import { createInvoicePdf } from '../invoicePdf';

const API_BASE = 'http://localhost:3001/api';

const SNACK_CATEGORIES = [
  { key: 'combos', label: 'Combos & Offers' },
  { key: 'drinks', label: 'Beverages' },
  { key: 'snacks', label: 'Snacks & Puffs' },
  { key: 'sandwiches', label: 'Sandwiches' },
  { key: 'maggie', label: 'Maggie & Noodles' },
  { key: 'pizza', label: 'Pizza & Garlic Bread' },
  { key: 'other', label: 'Misc & Extras' }
];

// Saves a text file and opens the native share sheet on Android/iOS;
// falls back to a browser download on the web/Windows build.
async function downloadFile(filename, content, mimeType = 'text/plain') {
  if (Capacitor.isNativePlatform()) {
    try {
      const { uri } = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8
      });
      await Share.share({ title: filename, url: uri });
    } catch (err) {
      console.error('Failed to save/share file:', err);
    }
    return;
  }

  const blob = new Blob([content], { type: `${mimeType};charset=utf-8;` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// Specific Logic Task: Calculate Price Function
function calculatePrice(durationInMinutes, hourlyRate, minChargeMinutes = 0) {
  const effectiveMinutes = Math.max(durationInMinutes, minChargeMinutes);
  const price = (effectiveMinutes / 60) * hourlyRate;
  return Number(price.toFixed(2));
}

const getLocalISOString = () => {
  const tzOffset = (new Date()).getTimezoneOffset() * 60000;
  return (new Date(Date.now() - tzOffset)).toISOString().slice(0, -1);
};

const formatInvoiceTimestamp = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString();
};

function calculateSessionCafeteriaCost(session, snacks) {
  if (session && session.cafeteriaCost !== null && session.cafeteriaCost !== undefined) return Number(session.cafeteriaCost);
  if (session && (session.stationId === 'cafe' || session.activityId === 'a_snack')) return Number(session.totalCost) || 0;
  if (!session || !session.itemsSummary) return 0;
  let total = 0;
  const parts = session.itemsSummary.split(',');
  parts.forEach(part => {
    const match = part.trim().match(/^(\d+)x\s+(.+)$/i);
    if (match) {
      const qty = parseInt(match[1], 10);
      const name = match[2].trim().toLowerCase();
      const snack = snacks.find(s => s.name.toLowerCase() === name);
      if (snack) {
        total += qty * snack.price;
      }
    }
  });
  return total;
}

function makeSessionInvoice(session, stationName, cafeBill) {
  const start = new Date(session.startTime);
  const end = new Date(session.endTime);
  const total = Number(session.totalCost);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
    throw new Error('This session does not have valid start and end times for a PDF.');
  }
  if (!Number.isFinite(total) || total < 0 || !Number.isFinite(cafeBill) || cafeBill < 0 || cafeBill > total) {
    throw new Error('This session has invalid or inconsistent charges and cannot be printed.');
  }
  const gameFee = Number((total - cafeBill).toFixed(2));
  const outstanding = session.paymentMethod === 'unpaid'
    ? total
    : Math.min(total, Math.max(0, Number(session.unpaidAmount) || 0));
  const paidAmount = Number((total - outstanding).toFixed(2));
  const paymentStatus = outstanding === 0 ? 'paid' : paidAmount > 0 ? 'partially paid' : 'unpaid';

  return {
    documentTitle: 'SESSION BILL',
    invoiceNumber: session.invoiceNumber || `SESSION-${session.id}`,
    invoiceDate: session.endTime,
    business: { name: 'GameZone' },
    player: { name: session.playerName || 'Guest', phone: session.playerPhone || '' },
    session: {
      id: session.id,
      stationId: session.stationId,
      stationName: stationName || session.stationId,
      activityName: session.activityName || '',
      activityLog: session.activityLog || '',
      startTime: session.startTime,
      endTime: session.endTime,
      durationMinutes: Number(((end.getTime() - start.getTime()) / 60000).toFixed(2)),
      itemsSummary: session.itemsSummary || ''
    },
    charges: [
      { description: `Game fee${session.activityName ? ` - ${session.activityName}` : ''}`, amount: gameFee },
      ...(cafeBill > 0 ? [{ description: session.itemsSummary ? `Cafe bill - ${session.itemsSummary}` : 'Cafe bill', amount: cafeBill }] : [])
    ],
    subtotal: total,
    discount: 0,
    tax: 0,
    total,
    paidAmount,
    balanceDue: outstanding,
    paymentMethod: session.paymentMethod || 'cash',
    paymentStatus
  };
}

const formatStationType = (type) => {
  if (type === 'table_5x10') return 'Table 5x10';
  if (type === 'table_6x12') return 'Table 6x12';
  if (type === 'table_xingpai_6x12') return 'Xing Pai 6x12';
  if (type === 'steering_wheel') return 'Steering Wheel';
  if (type === 'console') return 'PS';
  if (type === 'pc') return 'PC';
  return type;
};

function Dashboard() {
  const [activeScreen, setActiveScreen] = useState('dashboard');
  const [stations, setStations] = useState([]);
  const [activities, setActivities] = useState([]);
  const [analytics, setAnalytics] = useState({ totalRevenue: 0, cashRevenue: 0, gpayRevenue: 0, unpaidRevenue: 0, allTimeUnpaid: 0, allTimeRevenue: 0, totalSessions: 0, mostPopularActivity: 'None' });
  const [isEditingAllTimeRevenue, setIsEditingAllTimeRevenue] = useState(false);
  const [allTimeRevenueAmount, setAllTimeRevenueAmount] = useState('0');
  const [allTimeRevenueAction, setAllTimeRevenueAction] = useState('add');
  const [allTimeRevenueDescription, setAllTimeRevenueDescription] = useState('');
  const [editingHistoryId, setEditingHistoryId] = useState(null);
  const [editingHistoryAmount, setEditingHistoryAmount] = useState('0');
  const [editingHistoryDescription, setEditingHistoryDescription] = useState('');
  const [selectedStationSnapshot, setSelectedStation] = useState(null);
  const selectedStation = selectedStationSnapshot ? (stations.find(s => s.id === selectedStationSnapshot.id) || selectedStationSnapshot) : null;
  const [showModal, setShowModal] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState('');
  const [playerName, setPlayerName] = useState('');
  const [playerPhone, setPlayerPhone] = useState('');
  const [plannedDuration, setPlannedDuration] = useState('');
  const [currentTime, setCurrentTime] = useState(new Date());

  const [showAddStationModal, setShowAddStationModal] = useState(false);
  const [newStationName, setNewStationName] = useState('');
  const [newStationType, setNewStationType] = useState('console');

  const [analyticsDate, setAnalyticsDate] = useState(getLocalISOString().split('T')[0]);
  const [showExtendModal, setShowExtendModal] = useState(false);
  const [extendMinutes, setExtendMinutes] = useState('15');
  const [showAddGameModal, setShowAddGameModal] = useState(false);
  const [newGameActivityId, setNewGameActivityId] = useState('');
  const [editingCostStationId, setEditingCostStationId] = useState(null);
  const [editCostValue, setEditCostValue] = useState('');
  const [showHistorySnackModal, setShowHistorySnackModal] = useState(false);
  const [editingHistorySession, setEditingHistorySession] = useState(null);
  const [historySnackQuantities, setHistorySnackQuantities] = useState({});
  const [showHistory, setShowHistory] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [sessionEditValue, setSessionEditValue] = useState('');
  const [editingSessionChargesId, setEditingSessionChargesId] = useState(null);
  const [gameFeeEditValue, setGameFeeEditValue] = useState('');
  const [cafeBillEditValue, setCafeBillEditValue] = useState('');
  const [snacks, setSnacks] = useState([]);
  const [showManageSnacks, setShowManageSnacks] = useState(false);
  const [editingSnackId, setEditingSnackId] = useState(null);
  const [snackDraft, setSnackDraft] = useState({ name: '', price: '', category: 'drinks' });
  const [snackManagementError, setSnackManagementError] = useState('');
  const [showSnackModal, setShowSnackModal] = useState(false);
  const [snackQuantities, setSnackQuantities] = useState({});
  const [isStandaloneSnack, setIsStandaloneSnack] = useState(false);
  const [activeAddCategory, setActiveAddCategory] = useState('combos');
  const [activeEditCategory, setActiveEditCategory] = useState('combos');
  const [editingSessionNameId, setEditingSessionNameId] = useState(null);
  const [sessionNameEditValue, setSessionNameEditValue] = useState('');
  const [sessionPhoneEditValue, setSessionPhoneEditValue] = useState('');
  const [editingSessionItemsId, setEditingSessionItemsId] = useState(null);
  const [sessionItemsEditValue, setSessionItemsEditValue] = useState('');

  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutStation, setCheckoutStation] = useState(null);
  const [checkoutPaymentMethod, setCheckoutPaymentMethod] = useState('cash');
  const [checkoutUnpaidAmount, setCheckoutUnpaidAmount] = useState('');
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [standalonePaymentMethod, setStandalonePaymentMethod] = useState('cash');
  const [standaloneUnpaidAmount, setStandaloneUnpaidAmount] = useState('');
  const [editingSessionPaymentId, setEditingSessionPaymentId] = useState(null);
  const [sessionPaymentEditValue, setSessionPaymentEditValue] = useState('cash');
  const [showExportModal, setShowExportModal] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [returnToExpenseHistory, setReturnToExpenseHistory] = useState(false);
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePaymentMethod, setExpensePaymentMethod] = useState('cash');
  const [customStartDate, setCustomStartDate] = useState(getLocalISOString().split('T')[0]);
  const [customEndDate, setCustomEndDate] = useState(getLocalISOString().split('T')[0]);
  const [historyTab, setHistoryTab] = useState('daily');

  const playedBeepsRef = useRef(new Set());

  const playBeep = () => {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const playTone = (freq, startOffset, duration) => {
        const osc = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        osc.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime + startOffset);
        gainNode.gain.setValueAtTime(0, audioCtx.currentTime + startOffset);
        gainNode.gain.linearRampToValueAtTime(0.3, audioCtx.currentTime + startOffset + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + startOffset + duration);
        osc.start(audioCtx.currentTime + startOffset);
        osc.stop(audioCtx.currentTime + startOffset + duration);
      };
      // Double beep at 880Hz
      playTone(880, 0, 0.15);
      playTone(880, 0.25, 0.15);
    } catch (err) {
      console.error("Web Audio API error playing beep:", err);
    }
  };

  useEffect(() => {
    stations.forEach(station => {
      if (station.isOccupied === 1 && station.activeSession) {
        const session = station.activeSession;
        const isPaused = session.status === 'paused';
        const start = new Date(session.startTime);
        let elapsedSecs = 0;
        if (isPaused) {
          const pausedAt = new Date(session.endTime);
          elapsedSecs = Math.max(0, (pausedAt - start) / 1000);
        } else {
          elapsedSecs = Math.max(0, (currentTime - start) / 1000);
        }
        const remainingSecs = (session.plannedDuration * 60) - elapsedSecs;

        if (remainingSecs <= 0) {
          if (!playedBeepsRef.current.has(session.id)) {
            playedBeepsRef.current.add(session.id);
            playBeep();
          }
        } else {
          if (playedBeepsRef.current.has(session.id)) {
            playedBeepsRef.current.delete(session.id);
          }
        }
      }
    });
  }, [currentTime, stations]);

  useEffect(() => {
    const initApp = async () => {
      try {
        const res = await fetch(`${API_BASE}/settings/business-date`);
        if (res.ok) {
          const data = await res.json();
          setAnalyticsDate(data.businessDate);
        }
      } catch (err) {
        console.error(err);
      }
    };
    initApp();

    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetchData();
  }, [analyticsDate]);

  const fetchData = async () => {
    try {
      const [stRes, actRes, anRes, snRes] = await Promise.all([
        fetch(`${API_BASE}/stations`).catch(() => ({ ok: false })),
        fetch(`${API_BASE}/activities`).catch(() => ({ ok: false })),
        fetch(`${API_BASE}/analytics?date=${analyticsDate}`).catch(() => ({ ok: false })),
        fetch(`${API_BASE}/snacks`).catch(() => ({ ok: false }))
      ]);

      if (stRes.ok) {
        const stData = await stRes.json();
        setStations(stData);
      }
      if (actRes.ok) {
        const actData = await actRes.json();
        setActivities(actData);
      }
      if (anRes.ok) {
        const anData = await anRes.json();
        setAnalytics(anData);
      }
      if (snRes && snRes.ok) {
        const snData = await snRes.json();
        setSnacks(snData);
      }
    } catch (err) {
      console.error("Error fetching data:", err);
    }
  };

  // ponytail: itemized breakdown re-derives price from the live snacks table (no per-line-item price snapshot exists yet); session.cafeteriaCost is the source of truth for the aggregate split, this function is best-effort for per-SKU detail only, upgrade if a renamed/discontinued snack's historical per-item breakdown must be exact.
  // Helper to parse itemsSummary and return list of snack sales
  const getCafeteriaSalesReport = (sessionsList) => {
    const sales = {};
    sessionsList.forEach(s => {
      if (s.itemsSummary) {
        const parts = s.itemsSummary.split(',');
        parts.forEach(part => {
          const match = part.trim().match(/^(\d+)x\s+(.+)$/);
          if (match) {
            const qty = parseInt(match[1], 10);
            const name = match[2].trim();
            const standardSnack = snacks.find(sn => sn.name.toLowerCase() === name.toLowerCase());
            const price = standardSnack ? standardSnack.price : 0;
            if (sales[name]) {
              sales[name].quantity += qty;
              sales[name].totalRevenue += qty * price;
            } else {
              sales[name] = {
                name,
                quantity: qty,
                price,
                totalRevenue: qty * price
              };
            }
          }
        });
      }
    });
    return Object.values(sales);
  };

  // Export sessions to CSV (Excel compatible)
  const exportToCSV = async (sessionsToExport, filename) => {
    const headers = ['Business Date', 'Station', 'Player Name', 'Mobile Number', 'Duration (Mins)', 'Start Time', 'End Time', 'Payment Method', 'Cafeteria Items', 'Revenue (INR)'];
    const rows = sessionsToExport.map(s => {
      const stationName = stations.find(st => st.id === s.stationId)?.name || (s.stationId === 'cafe' ? 'Cafeteria' : s.stationId);
      const date = s.businessDate || s.startTime.split('T')[0];
      const startTime = new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const endTime = s.endTime ? new Date(s.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
      return [
        date,
        stationName,
        s.playerName || 'Guest',
        s.playerPhone || '',
        Math.round(s.durationMinutes) + 'm',
        startTime,
        endTime,
        s.paymentMethod || 'cash',
        s.itemsSummary || 'None',
        (s.totalCost || 0).toFixed(2)
      ];
    });

    const csvContent = [
      headers.join(','),
      ...rows.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(','))
    ].join('\r\n');

    await downloadFile(filename, csvContent, 'text/csv');
  };

  // Export sessions to beautiful TXT format
  const exportToTXT = async (sessionsToExport, title, filename, expensesToExport = []) => {
    let content = `==================================================\n`;
    content += `               GAMEZONE REPORT                    \n`;
    content += `   ${title.toUpperCase()}                         \n`;
    content += `==================================================\n\n`;

    let totalRev = 0;
    let cashRev = 0;
    let gpayRev = 0;
    let unpaidRev = 0;
    let gameRev = 0;
    let cafeteriaRev = 0;

    content += String("STATION").padEnd(15) +
      String("PLAYER").padEnd(15) +
      String("DURATION").padEnd(10) +
      String("PAYMENT").padEnd(10) +
      String("REVENUE").padStart(10) + "\n";
    content += `--------------------------------------------------------------------------------\n`;

    sessionsToExport.forEach(s => {
      const stationName = stations.find(st => st.id === s.stationId)?.name || (s.stationId === 'cafe' ? 'Cafeteria' : s.stationId);
      const player = s.playerName || 'Guest';
      const duration = Math.round(s.durationMinutes) + 'm';
      const payment = (s.paymentMethod || 'cash').toUpperCase();
      const cost = `INR ${(s.totalCost || 0).toFixed(2)}`;

      let sessionCafeteriaCost = 0;
      if (s.cafeteriaCost !== null && s.cafeteriaCost !== undefined) {
        sessionCafeteriaCost = s.cafeteriaCost;
      } else if (s.stationId === 'cafe' || s.activityId === 'a_snack') {
        sessionCafeteriaCost = s.totalCost || 0;
      } else if (s.itemsSummary) {
        const parts = s.itemsSummary.split(',');
        parts.forEach(part => {
          const match = part.trim().match(/^(\d+)x\s+(.+)$/);
          if (match) {
            const qty = parseInt(match[1], 10);
            const name = match[2].trim().toLowerCase();
            const snack = snacks.find(sn => sn.name.toLowerCase() === name);
            const price = snack ? snack.price : 0;
            sessionCafeteriaCost += qty * price;
          }
        });
      }

      const sessionGameCost = (s.stationId === 'cafe' || s.activityId === 'a_snack') ? 0 : Math.max(0, (s.totalCost || 0) - sessionCafeteriaCost);

      const sessionPaidAmount = s.paymentMethod === 'unpaid' ? 0 : Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
      let paidCafeteriaCost = Math.min(sessionCafeteriaCost, sessionPaidAmount);
      let paidGameCost = sessionPaidAmount - paidCafeteriaCost;

      if (s.paymentMethod === 'gpay') {
        gpayRev += sessionPaidAmount;
        totalRev += sessionPaidAmount;
        cafeteriaRev += paidCafeteriaCost;
        gameRev += paidGameCost;
      } else if (s.paymentMethod === 'unpaid') {
        // Handled in unpaidRev
      } else {
        cashRev += sessionPaidAmount;
        totalRev += sessionPaidAmount;
        cafeteriaRev += paidCafeteriaCost;
        gameRev += paidGameCost;
      }

      unpaidRev += s.paymentMethod === 'unpaid' ? (s.totalCost || 0) : (s.unpaidAmount || 0);

      content += String(stationName).padEnd(15) +
        String(player).padEnd(15) +
        String(duration).padEnd(10) +
        String(payment).padEnd(10) +
        String(cost).padStart(10) + "\n";

      if (s.itemsSummary) {
        content += `   ↳ Items: ${s.itemsSummary}\n`;
      }
    });

    // Handle Expenses Section if present
    let totalExp = 0;
    let cashExp = 0;
    let gpayExp = 0;

    if (expensesToExport.length > 0) {
      content += `\n==================================================\n`;
      content += `               CAFETERIA EXPENSES                 \n`;
      content += `==================================================\n`;
      content += String("DESCRIPTION").padEnd(30) +
        String("PAYMENT").padEnd(15) +
        String("AMOUNT").padStart(10) + "\n";
      content += `--------------------------------------------------------------------------------\n`;

      expensesToExport.forEach(e => {
        const desc = e.description || 'Expense';
        const pay = (e.paymentMethod || 'cash').toUpperCase();
        const amt = `INR ${(e.amount || 0).toFixed(2)}`;

        totalExp += e.amount || 0;
        if (e.paymentMethod === 'gpay') {
          gpayExp += e.amount || 0;
        } else {
          cashExp += e.amount || 0;
        }

        content += String(desc).padEnd(30) +
          String(pay).padEnd(15) +
          String(amt).padStart(10) + "\n";
      });
      content += `--------------------------------------------------------------------------------\n`;
      content += `TOTAL EXPENSES:       INR ${totalExp.toFixed(2)}\n`;
    }

    content += `\n==================================================\n`;
    content += `               SUMMARY REPORT                     \n`;
    content += `==================================================\n`;
    content += `GROSS REVENUE (PAID): INR ${totalRev.toFixed(2)}\n`;
    content += `CAFETERIA GROSS:      INR ${cafeteriaRev.toFixed(2)}\n`;
    if (totalExp > 0) {
      content += `CAFETERIA EXPENSES:   INR ${totalExp.toFixed(2)}\n`;
      content += `CAFETERIA NET:        INR ${(cafeteriaRev - totalExp).toFixed(2)}\n`;
    }
    content += `GAME REVENUE:         INR ${gameRev.toFixed(2)}\n`;
    content += `--------------------------------------------------\n`;
    content += `NET REVENUE (TOTAL):  INR ${(totalRev - totalExp).toFixed(2)}\n`;
    content += `NET CASH REVENUE:     INR ${(cashRev - cashExp).toFixed(2)} (Gross: INR ${cashRev.toFixed(2)}, spent: INR ${cashExp.toFixed(2)})\n`;
    content += `NET GPAY REVENUE:     INR ${(gpayRev - gpayExp).toFixed(2)} (Gross: INR ${gpayRev.toFixed(2)}, spent: INR ${gpayExp.toFixed(2)})\n`;
    if (unpaidRev > 0) {
      content += `UNPAID REVENUE:       INR ${unpaidRev.toFixed(2)}\n`;
    }
    content += `TOTAL SESSIONS:       ${sessionsToExport.length}\n`;
    content += `==================================================\n`;

    const windowsContent = content.replace(/\r?\n/g, '\r\n');
    await downloadFile(filename, windowsContent, 'text/plain');
  };

  // Export cafeteria sales summary to CSV
  const exportCafeteriaToCSV = async (salesData, filename) => {
    const headers = ['Cafeteria Item', 'Quantity Sold', 'Unit Price (INR)', 'Total Revenue (INR)'];
    const rows = salesData.map(item => [
      item.name,
      item.quantity,
      item.price.toFixed(2),
      item.totalRevenue.toFixed(2)
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(','))
    ].join('\r\n');

    await downloadFile(filename, csvContent, 'text/csv');
  };

  // Export cafeteria sales summary to beautiful TXT report
  const exportCafeteriaToTXT = async (salesData, title, filename) => {
    let content = `==================================================\n`;
    content += `          GAMEZONE CAFETERIA SALES REPORT         \n`;
    content += `   ${title.toUpperCase()}                         \n`;
    content += `==================================================\n\n`;

    content += String("ITEM NAME").padEnd(20) +
      String("QTY SOLD").padEnd(12) +
      String("UNIT PRICE").padEnd(12) +
      String("TOTAL REVENUE").padStart(15) + "\n";
    content += `--------------------------------------------------------------------------------\n`;

    let grandTotal = 0;
    salesData.forEach(item => {
      grandTotal += item.totalRevenue;
      content += String(item.name).padEnd(20) +
        String(item.quantity).padEnd(12) +
        String(`INR ${item.price.toFixed(2)}`).padEnd(12) +
        String(`INR ${item.totalRevenue.toFixed(2)}`).padStart(15) + "\n";
    });

    content += `--------------------------------------------------------------------------------\n`;
    content += `GRAND TOTAL CAFETERIA REVENUE: INR ${grandTotal.toFixed(2)}\n`;
    content += `==================================================\n`;

    const windowsContent = content.replace(/\r?\n/g, '\r\n');
    await downloadFile(filename, windowsContent, 'text/plain');
  };

  // Export cafeteria expenses to CSV
  const exportExpensesToCSV = async (expensesToExport, filename) => {
    const headers = ['Business Date', 'Description', 'Payment Method', 'Timestamp', 'Amount Spent (INR)'];
    const rows = expensesToExport.map(e => {
      const date = e.businessDate || e.timestamp.split('T')[0];
      const time = new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return [
        date,
        e.description || 'Expense',
        e.paymentMethod || 'cash',
        time,
        (e.amount || 0).toFixed(2)
      ];
    });

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(','))
    ].join('\r\n');

    await downloadFile(filename, csvContent, 'text/csv');
  };

  // Export cafeteria expenses to TXT format
  const exportExpensesToTXT = async (expensesToExport, title, filename) => {
    let content = `==================================================\n`;
    content += `         GAMEZONE CAFETERIA EXPENSES REPORT       \n`;
    content += `   ${title.toUpperCase()}                         \n`;
    content += `==================================================\n\n`;

    content += String("TIMESTAMP").padEnd(12) +
      String("PAYMENT").padEnd(10) +
      String("DESCRIPTION").padEnd(30) +
      String("AMOUNT").padStart(10) + "\n";
    content += `--------------------------------------------------------------------------------\n`;

    let total = 0;
    expensesToExport.forEach(e => {
      const time = new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const pay = (e.paymentMethod || 'cash').toUpperCase();
      const desc = e.description || 'Expense';
      const amt = `INR ${(e.amount || 0).toFixed(2)}`;
      total += e.amount || 0;

      content += String(time).padEnd(12) +
        String(pay).padEnd(10) +
        String(desc).padEnd(30) +
        String(amt).padStart(10) + "\n";
    });

    content += `--------------------------------------------------------------------------------\n`;
    content += `TOTAL CAFETERIA EXPENSES: INR ${total.toFixed(2)}\n`;
    content += `==================================================\n`;

    const windowsContent = content.replace(/\r?\n/g, '\r\n');
    await downloadFile(filename, windowsContent, 'text/plain');
  };

  const handleExportAllTime = async (type, format) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/all`);
      if (res.ok) {
        const allSessions = await res.json();
        if (type === 'sessions') {
          if (format === 'csv') {
            exportToCSV(allSessions, `gamezone_all_time_sessions.csv`);
          } else {
            exportToTXT(allSessions, 'All-Time Session History', `gamezone_all_time_sessions.txt`);
          }
        } else if (type === 'cafeteria') {
          const sales = getCafeteriaSalesReport(allSessions);
          if (format === 'csv') {
            exportCafeteriaToCSV(sales, `gamezone_all_time_cafeteria_sales.csv`);
          } else {
            exportCafeteriaToTXT(sales, 'All-Time Cafeteria Sales Summary', `gamezone_all_time_cafeteria_sales.txt`);
          }
        }
      }
    } catch (err) {
      console.error("Error exporting all-time data:", err);
    }
  };

  const handleExportRange = async (rangeType, type, format) => {
    try {
      const todayStr = getLocalISOString().split('T')[0];
      const today = new Date(todayStr);
      let startDate = todayStr;
      let endDate = todayStr;

      if (rangeType === 'week') {
        const past = new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000);
        startDate = past.toISOString().split('T')[0];
      } else if (rangeType === 'month') {
        const past = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000);
        startDate = past.toISOString().split('T')[0];
      } else if (rangeType === 'custom') {
        startDate = customStartDate;
        endDate = customEndDate;
      }

      const title = `${rangeType === 'week' ? 'Last Week' : rangeType === 'month' ? 'Last Month' : 'Custom Range'} (${startDate} to ${endDate})`;
      const filenameSuffix = `${startDate}_to_${endDate}`;

      const sessionsRes = await fetch(`${API_BASE}/sessions/all`);
      if (!sessionsRes.ok) throw new Error("Failed to fetch sessions");
      const allSessions = await sessionsRes.json();

      const filteredSessions = allSessions.filter(s => {
        const bd = s.businessDate || s.startTime.split('T')[0];
        return bd >= startDate && bd <= endDate;
      });

      if (type === 'sessions') {
        let filteredExpenses = [];
        if (format === 'txt') {
          const expensesRes = await fetch(`${API_BASE}/cafeteria-expenses/all`);
          if (expensesRes.ok) {
            const allExpenses = await expensesRes.json();
            filteredExpenses = allExpenses.filter(e => {
              const bd = e.businessDate || e.timestamp.split('T')[0];
              return bd >= startDate && bd <= endDate;
            });
          }
        }

        if (format === 'csv') {
          exportToCSV(filteredSessions, `gamezone_sessions_${filenameSuffix}.csv`);
        } else {
          exportToTXT(filteredSessions, title, `gamezone_sessions_${filenameSuffix}.txt`, filteredExpenses);
        }
      } else if (type === 'cafeteria') {
        const sales = getCafeteriaSalesReport(filteredSessions);
        if (format === 'csv') {
          exportCafeteriaToCSV(sales, `gamezone_cafeteria_sales_${filenameSuffix}.csv`);
        } else {
          exportCafeteriaToTXT(sales, title, `gamezone_cafeteria_sales_${filenameSuffix}.txt`);
        }
      } else if (type === 'expenses') {
        const expensesRes = await fetch(`${API_BASE}/cafeteria-expenses/all`);
        if (expensesRes.ok) {
          const allExpenses = await expensesRes.json();
          const filteredExpenses = allExpenses.filter(e => {
            const bd = e.businessDate || e.timestamp.split('T')[0];
            return bd >= startDate && bd <= endDate;
          });

          if (format === 'csv') {
            exportExpensesToCSV(filteredExpenses, `gamezone_expenses_${filenameSuffix}.csv`);
          } else {
            exportExpensesToTXT(filteredExpenses, title, `gamezone_expenses_${filenameSuffix}.txt`);
          }
        }
      }
    } catch (err) {
      console.error("Error exporting range data:", err);
      alert("Failed to export range data: " + err.message);
    }
  };

  const handleStartSession = async () => {
    if (!selectedStation || !selectedActivity) return;
    try {
      const res = await fetch(`${API_BASE}/sessions/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId: selectedStation.id, activityId: selectedActivity, playerName, playerPhone })
      });
      if (res.ok) {
        setShowModal(false);
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to start session");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCloseDay = async () => {
    if (!window.confirm("Are you sure you want to close the shop for this business day? This will start a new business day.")) return;
    try {
      const res = await fetch(`${API_BASE}/settings/close-day`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setAnalyticsDate(data.businessDate);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleExtendSession = async () => {
    if (!selectedStation) return;

    const originalActivity = activities.find(a => a.id === selectedStation.activeSession.activityId);
    let addedCost = 0;
    if (originalActivity && originalActivity.durationMinutes > 0) {
      addedCost = (originalActivity.price / originalActivity.durationMinutes) * Number(extendMinutes);
    }

    try {
      const res = await fetch(`${API_BASE}/sessions/extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId: selectedStation.id, addedMinutes: Number(extendMinutes), addedCost: Number(addedCost.toFixed(2)) })
      });
      if (res.ok) {
        setShowExtendModal(false);
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to extend session");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddGame = async () => {
    if (!selectedStation || !newGameActivityId) return;
    try {
      const res = await fetch(`${API_BASE}/sessions/add-game`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId: selectedStation.id, newActivityId: newGameActivityId })
      });
      if (res.ok) {
        setShowAddGameModal(false);
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to add game");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCancelSession = async (stationId) => {
    if (!window.confirm("Are you sure you want to cancel this session? It will not be counted towards revenue.")) return;
    try {
      const res = await fetch(`${API_BASE}/sessions/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId })
      });
      if (res.ok) {
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to cancel session");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleUpdateCost = async (stationId) => {
    try {
      await fetch(`${API_BASE}/sessions/update-cost`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId, newCost: Number(editCostValue) })
      });
      setEditingCostStationId(null);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleStopSession = async (stationId, sessionId, paymentMethod = 'cash', unpaidAmount = 0) => {
      const res = await fetch(`${API_BASE}/sessions/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId, sessionId, paymentMethod, unpaidAmount })
      });
      if (res.ok) {
        const result = await res.json();
        fetchData();
        return result;
      } else {
        const err = await res.json();
        throw new Error(err.error || 'Failed to stop session.');
      }
  };

  const handlePauseSession = async (stationId) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId })
      });
      if (res.ok) {
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to pause session");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleResumeSession = async (stationId) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationId })
      });
      if (res.ok) {
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to resume session");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const getActivityRate = (activityId) => {
    const act = activities.find(a => a.id === activityId);
    return act ? act.hourlyRate : 0;
  };

  const handleAddStation = async () => {
    if (!newStationName) return;
    try {
      await fetch(`${API_BASE}/stations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newStationName, type: newStationType })
      });
      setShowAddStationModal(false);
      setNewStationName('');
      setNewStationType('console');
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleSaveSnack = async (event) => {
    event.preventDefault();
    const price = Number(snackDraft.price);
    if (!snackDraft.name.trim() || !Number.isFinite(price) || price < 0) {
      setSnackManagementError('Enter a snack name and a valid non-negative price.');
      return;
    }

    try {
      const response = await fetch(
        editingSnackId ? `${API_BASE}/snacks/${editingSnackId}` : `${API_BASE}/snacks`,
        {
          method: editingSnackId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snackDraft, name: snackDraft.name.trim(), price })
        }
      );
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Unable to save snack.');
      }
      setSnackDraft({ name: '', price: '', category: 'drinks' });
      setEditingSnackId(null);
      setSnackManagementError('');
      await fetchData();
    } catch (error) {
      setSnackManagementError(error.message || 'Unable to save snack.');
    }
  };

  const handleDeleteSnack = async (snack) => {
    if (!window.confirm(`Remove ${snack.name} from the snack menu?`)) return;
    try {
      const response = await fetch(`${API_BASE}/snacks/${snack.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Unable to remove snack.');
      }
      if (editingSnackId === snack.id) {
        setEditingSnackId(null);
        setSnackDraft({ name: '', price: '', category: 'drinks' });
      }
      setSnackManagementError('');
      await fetchData();
    } catch (error) {
      setSnackManagementError(error.message || 'Unable to remove snack.');
    }
  };

  const handleUpdateAllTimeRevenue = async () => {
    if (!allTimeRevenueAmount || isNaN(Number(allTimeRevenueAmount)) || Number(allTimeRevenueAmount) <= 0) {
      alert("Please enter a valid positive amount");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/settings/all-time-revenue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: allTimeRevenueAction,
          amount: Number(allTimeRevenueAmount),
          description: allTimeRevenueDescription
        })
      });
      if (res.ok) {
        setIsEditingAllTimeRevenue(false);
        setAllTimeRevenueAmount('');
        setAllTimeRevenueDescription('');
        setAllTimeRevenueAction('add');
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to update total revenue");
      }
    } catch (err) {
      console.error("Error updating all-time revenue:", err);
    }
  };

  const handleUpdateHistory = async (id) => {
    if (editingHistoryAmount === '' || isNaN(Number(editingHistoryAmount))) {
      alert("Please enter a valid amount");
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/settings/revenue-history/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(editingHistoryAmount),
          description: editingHistoryDescription
        })
      });
      if (res.ok) {
        setEditingHistoryId(null);
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to update history entry");
      }
    } catch (err) {
      console.error("Error updating history:", err);
    }
  };

  const handleDeleteHistory = async (id) => {
    if (!window.confirm("Are you sure you want to delete this adjustment? Total revenue will be adjusted accordingly.")) return;
    try {
      const res = await fetch(`${API_BASE}/settings/revenue-history/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        fetchData();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to delete history entry");
      }
    } catch (err) {
      console.error("Error deleting history:", err);
    }
  };

  const handleUpdateSessionCost = async (sessionId, newCost) => {
    try {
      await fetch(`${API_BASE}/sessions/${sessionId}/update-cost`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newCost: Number(newCost) })
      });
      setEditingSessionId(null);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleUpdateSessionCharges = async (sessionId) => {
    const gameFee = Number(gameFeeEditValue);
    const cafeBill = Number(cafeBillEditValue);
    if (gameFeeEditValue.trim() === '' || cafeBillEditValue.trim() === ''
      || !Number.isFinite(gameFee) || gameFee < 0 || !Number.isFinite(cafeBill) || cafeBill < 0) {
      alert('Enter valid non-negative game and cafe charges.');
      return;
    }
    try {
      const response = await fetch(`${API_BASE}/sessions/${sessionId}/update-charges`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameFee, cafeBill })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to update session charges.');
      setEditingSessionChargesId(null);
      await fetchData();
    } catch (error) {
      alert(error.message || 'Failed to update session charges.');
    }
  };

  const handlePrintSessionPdf = async (session) => {
    try {
      const invoiceResponse = await fetch(`${API_BASE}/sessions/${session.id}/invoice`);
      let invoice;
      if (invoiceResponse.ok) {
        invoice = await invoiceResponse.json();
      } else if (invoiceResponse.status === 404) {
        const stationName = stations.find(station => station.id === session.stationId)?.name || session.stationId;
        invoice = makeSessionInvoice(session, stationName, calculateSessionCafeteriaCost(session, snacks));
      } else {
        const error = await invoiceResponse.json();
        throw new Error(error.error || 'Unable to load this session invoice.');
      }

      const pdf = createInvoicePdf(invoice);
      if (Capacitor.isNativePlatform()) {
        let binary = '';
        pdf.forEach(byte => { binary += String.fromCharCode(byte); });
        const { uri } = await Filesystem.writeFile({
          path: `${invoice.invoiceNumber || 'session'}.pdf`,
          data: window.btoa(binary),
          directory: Directory.Cache
        });
        await Share.share({ title: invoice.invoiceNumber || 'Session PDF', url: uri });
      } else {
        const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
        const printWindow = window.open(url, '_blank');
        if (!printWindow) {
          URL.revokeObjectURL(url);
          throw new Error('Allow pop-ups to open the session PDF for printing.');
        }
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (error) {
      alert(error.message || 'Unable to create the session PDF.');
    }
  };

  const handleDeleteSession = async (sessionId) => {
    if (!window.confirm('Are you sure you want to delete this session permanently? This action cannot be undone.')) return;
    try {
      await fetch(`${API_BASE}/sessions/${sessionId}`, { method: 'DELETE' });
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleRemoveStation = async (stationId) => {
    if (!window.confirm('Are you sure you want to remove this station?')) return;
    try {
      const res = await fetch(`${API_BASE}/stations/${stationId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) alert(data.error);
      else fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleOpenSnackModal = (station = null) => {
    setSelectedStation(station);
    setIsStandaloneSnack(!station);
    setSnackQuantities({});
    setPlayerName('');
    setPlayerPhone('');
    setShowSnackModal(true);
  };

  const handleUpdateSnackQuantity = (snackId, delta) => {
    setSnackQuantities(prev => {
      const current = prev[snackId] || 0;
      const next = Math.max(0, current + delta);
      return { ...prev, [snackId]: next };
    });
  };

  const handleCheckoutSnacks = async () => {
    let addedCost = 0;
    let items = [];
    Object.entries(snackQuantities).forEach(([snackId, qty]) => {
      if (qty > 0) {
        const snack = snacks.find(s => s.id === snackId);
        if (snack) {
          addedCost += snack.price * qty;
          items.push(`${qty}x ${snack.name}`);
        }
      }
    });

    if (items.length === 0) return;
    const addedItemsStr = items.join(', ');

    try {
      if (isStandaloneSnack) {
        await fetch(`${API_BASE}/orders/standalone`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerName, playerPhone, totalCost: addedCost, itemsSummary: addedItemsStr, paymentMethod: standalonePaymentMethod, unpaidAmount: standalonePaymentMethod === 'unpaid' ? addedCost : 0 })
        });
      } else {
        await fetch(`${API_BASE}/sessions/${selectedStation.activeSession.id}/add-snack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ addedCost, addedItems: addedItemsStr })
        });
      }
      setShowSnackModal(false);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };


  const handleOpenHistorySnackModal = (session) => {
    setEditingHistorySession(session);
    
    // Parse current itemsSummary into quantities object
    const quantities = {};
    snacks.forEach(s => { quantities[s.id] = 0; });
    
    if (session.itemsSummary) {
      const parts = session.itemsSummary.split(',');
      parts.forEach(part => {
        const match = part.trim().match(/^(\d+)x\s+(.+)$/i);
        if (match) {
          const qty = parseInt(match[1], 10);
          const name = match[2].trim().toLowerCase();
          const snack = snacks.find(s => s.name.toLowerCase() === name);
          if (snack) {
            quantities[snack.id] = qty;
          }
        }
      });
    }
    setHistorySnackQuantities(quantities);
    setShowHistorySnackModal(true);
  };

  const handleUpdateHistorySnackQuantity = (snackId, change) => {
    setHistorySnackQuantities(prev => ({
      ...prev,
      [snackId]: Math.max(0, (prev[snackId] || 0) + change)
    }));
  };

  const handleSaveHistorySnacks = async () => {
    if (!editingHistorySession) return;

    // Calculate old cafeteria cost
    const oldCafeCost = calculateSessionCafeteriaCost(editingHistorySession, snacks);

    // Build new itemsSummary and new cafeteria cost
    const activeItems = Object.entries(historySnackQuantities)
      .filter(([_, qty]) => qty > 0)
      .map(([id, qty]) => {
        const snack = snacks.find(s => s.id === id);
        return { name: snack.name, qty, price: snack.price };
      });

    const newItems = activeItems.map(item => `${item.qty}x ${item.name}`).join(', ');
    const newCafeCost = activeItems.reduce((sum, item) => sum + item.qty * item.price, 0);

    // Calculate new total cost (adjust total cost by the cafeteria price difference)
    const diff = newCafeCost - oldCafeCost;
    const newTotalCost = Math.max(0, (editingHistorySession.totalCost || 0) + diff);

    try {
      await fetch(`${API_BASE}/sessions/${editingHistorySession.id}/update-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newItems, newTotalCost, newCafeCost })
      });
      setShowHistorySnackModal(false);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleUpdateSessionName = async (sessionId, newName, newPhone) => {
    try {
      await fetch(`${API_BASE}/sessions/${sessionId}/update-name`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName, newPhone })
      });
      setEditingSessionNameId(null);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleUpdateSessionPayment = async (sessionId, newPaymentMethod) => {
    try {
      await fetch(`${API_BASE}/sessions/${sessionId}/update-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPaymentMethod })
      });
      setEditingSessionPaymentId(null);
      fetchData();
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddExpense = async () => {
    if (!expenseDescription || !expenseAmount) return;
    try {
      const res = await fetch(`${API_BASE}/cafeteria-expenses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: expenseDescription,
          amount: Number(expenseAmount),
          paymentMethod: expensePaymentMethod
        })
      });
      if (res.ok) {
        setShowExpenseModal(false);
        setExpenseDescription('');
        setExpenseAmount('');
        setExpensePaymentMethod('cash');
        if (returnToExpenseHistory) setActiveScreen('expenses');
        setReturnToExpenseHistory(false);
        fetchData();
      } else {
        const errData = await res.ok ? {} : await res.json();
        alert(errData.error || "Failed to add expense");
      }
    } catch (err) {
      console.error("Error adding expense:", err);
    }
  };

  const handleDeleteExpense = async (expenseId) => {
    if (!window.confirm("Are you sure you want to delete this expense?")) return;
    try {
      const res = await fetch(`${API_BASE}/cafeteria-expenses/${expenseId}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error("Error deleting expense:", err);
    }
  };

  if (activeScreen === 'expenses') {
    const expenses = analytics.allExpensesList || [];
    const totalExpenses = expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);

    return (
      <div className="p-4 sm:p-8 max-w-7xl mx-auto">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <button onClick={() => setActiveScreen('dashboard')} className="text-sm text-gray-400 hover:text-white mb-3">
              ← Back to Dashboard
            </button>
            <h1 className="text-3xl font-bold flex items-center">
              <Coffee size={28} className="mr-3 text-amber-500" />
              Cafeteria Expenses
            </h1>
            <p className="text-gray-400 mt-1">Separate history of all logged cafeteria expenses</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-red-400 font-bold bg-red-500/10 px-3 py-2 rounded-xl border border-red-500/20">
              Total: ₹{totalExpenses.toFixed(2)}
            </span>
            <button
              onClick={() => {
                setReturnToExpenseHistory(true);
                setActiveScreen('dashboard');
                setShowExpenseModal(true);
              }}
              className="bg-accent-green text-dark-900 px-4 py-2 rounded-xl font-bold text-sm"
            >
              Add Expense
            </button>
          </div>
        </header>

        <div className="glass-panel rounded-2xl border border-dark-700 p-4 sm:p-6">
          <div className="space-y-3">
            {expenses.length > 0 ? expenses.map(expense => (
              <div key={expense.id} className="bg-dark-900/50 border border-dark-700/50 rounded-xl p-4 flex justify-between items-center gap-4">
                <div>
                  <span className="font-semibold text-gray-200 block">{expense.description}</span>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${expense.paymentMethod === 'gpay'
                      ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                      : 'bg-green-500/10 text-green-400 border border-green-500/20'
                    }`}>
                      {expense.paymentMethod}
                    </span>
                    <span className="text-xs text-gray-500">
                      {new Date(expense.timestamp).toLocaleString()}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-red-400 font-bold font-mono">₹{Number(expense.amount || 0).toFixed(2)}</span>
                  <button
                    onClick={() => handleDeleteExpense(expense.id)}
                    className="text-gray-500 hover:text-red-400 p-1"
                    title="Delete expense"
                    aria-label={`Delete ${expense.description}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            )) : (
              <div className="text-center py-16 border border-dashed border-dark-700 rounded-2xl text-gray-500">
                No cafeteria expenses logged yet.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (activeScreen !== 'dashboard') {
    return <PlayerCenter initialView={activeScreen} onBack={() => setActiveScreen('dashboard')} />;
  }

  const occupiedStationCount = stations.filter(station => station.isOccupied === 1).length;

  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <header className="mb-4 sm:mb-8 flex flex-col sm:flex-row items-start sm:items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-accent-blue to-accent-green mb-2 flex items-center">
            <Gamepad2 className="mr-3 text-accent-blue" size={36} />
            Gamezone Dashboard
          </h1>
          <p className="text-gray-400">Manage sessions and track revenue in real-time</p>
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
          <div
            className="flex items-center gap-2 rounded-full border border-dark-700 bg-dark-800 px-4 py-2 text-sm shadow-sm"
            aria-label={`${occupiedStationCount} of ${stations.length} stations occupied`}
            aria-live="polite"
          >
            <span className="text-gray-400 font-medium">Live:</span>
            <span className="font-bold text-accent-green">{occupiedStationCount}</span>
            <span className="text-gray-500">/</span>
            <span className="font-semibold text-gray-300">{stations.length}</span>
          </div>
          <div className="text-right">
          <p className="text-xl font-mono text-gray-300">{currentTime.toLocaleTimeString()}</p>
          </div>
        </div>
      </header>

      {/* Analytics Panel */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 mt-4 sm:mt-8 gap-4 md:gap-0">
        <div className="flex flex-wrap items-center gap-2 sm:space-x-4">
          <h2 className="text-xl font-bold w-full sm:w-auto mb-2 sm:mb-0">Revenue Analytics</h2>
          <button
            onClick={() => setShowHistory(!showHistory)}
            className="text-xs bg-dark-700 active:bg-dark-600 text-gray-300 px-3 py-1 rounded-lg border border-dark-600 transition-colors"
          >
            {showHistory ? 'Hide Session History' : 'Edit Past Sessions'}
          </button>
          <button
            onClick={handleCloseDay}
            className="text-xs bg-red-500/20 active:bg-red-500/40 text-red-400 font-bold px-3 py-1 rounded-lg border border-red-500/30 transition-colors"
          >
            Close Shop (New Day)
          </button>
          <button
            onClick={() => setShowExportModal(true)}
            className="text-xs bg-blue-500/20 active:bg-blue-500/40 text-blue-400 font-bold px-3 py-1 rounded-lg border border-blue-500/30 transition-colors flex items-center"
          >
            <Download size={12} className="mr-1" />
            <span>Export Reports</span>
          </button>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-sm text-gray-400 font-medium">Business Date:</span>
          <input
            type="date"
            value={analyticsDate}
            onChange={(e) => setAnalyticsDate(e.target.value)}
            className="bg-dark-800 border border-dark-700 text-white p-2 rounded-lg outline-none focus:border-accent-green"
          />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
        <div className="glass-panel p-6 rounded-2xl border-l-4 border-l-accent-green transform transition-all active:scale-105">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-gray-400 font-medium">Today's Revenue</h3>
            <div className="p-2 bg-dark-700 rounded-lg text-accent-green"><DollarSign size={24} /></div>
          </div>
          <p className="text-3xl font-bold text-accent-green">₹{(analytics.totalRevenue || 0).toFixed(2)} <span className="text-xs text-gray-400 font-normal">(Net)</span></p>

          <div className="flex justify-between text-xs text-gray-300 mt-3 font-medium border-t border-dark-700/30 pt-3">
            <span className="flex items-center gap-1" title={`Gameplay Sales: ₹${(analytics.gameRevenue || 0).toFixed(2)}`}>
              <span className="w-2 h-2 rounded-full bg-accent-blue inline-block"></span>
              Games: ₹{(analytics.gameRevenue || 0).toFixed(2)}
            </span>
            <span className="flex items-center gap-1" title={`Gross Cafe Sales: ₹${(analytics.grossCafeteriaRevenue || 0).toFixed(2)} | Cafe Expenses: ₹${(analytics.totalExpenses || 0).toFixed(2)}`}>
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block"></span>
              Cafeteria: ₹{(analytics.cafeteriaRevenue || 0).toFixed(2)}
            </span>
          </div>

          <div className="flex justify-between text-[11px] text-gray-500 mt-2 font-mono border-t border-dark-700/10 pt-2 gap-1">
            <span title={`Gross Cash Sales: ₹${(analytics.grossCashRevenue || 0).toFixed(2)} | Cash Expenses: ₹${(analytics.cashExpenses || 0).toFixed(2)}`}>Cash: ₹{(analytics.cashRevenue || 0).toFixed(2)}</span>
            <span title={`Gross GPay Sales: ₹${(analytics.grossGpayRevenue || 0).toFixed(2)} | GPay Expenses: ₹${(analytics.gpayExpenses || 0).toFixed(2)}`}>GPay: ₹{(analytics.gpayRevenue || 0).toFixed(2)}</span>
            {analytics.unpaidRevenue > 0 && (
              <span className="text-yellow-500 font-bold" title="Will pay later / unpaid">Unpaid: ₹{(analytics.unpaidRevenue || 0).toFixed(2)}</span>
            )}
          </div>
          {analytics.totalExpenses > 0 && (
            <div className="text-[10px] text-gray-500 mt-1.5 text-right font-medium">
              * ₹{(analytics.totalExpenses || 0).toFixed(2)} Cafe Expenses (deducted from Total Revenue)
            </div>
          )}
        </div>

        <div className="glass-panel p-6 rounded-2xl border-l-4 border-l-emerald-500 transform transition-all active:scale-105">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-gray-400 font-medium">Total Revenue</h3>
            <div className="p-2 bg-dark-700 rounded-lg text-emerald-500"><DollarSign size={24} /></div>
          </div>
          {isEditingAllTimeRevenue ? (
            <div className="space-y-3 p-3 bg-dark-900/60 rounded-xl border border-dark-700 animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="flex rounded-lg bg-zinc-900 p-0.5 border border-zinc-700">
                <button
                  type="button"
                  onClick={() => setAllTimeRevenueAction('add')}
                  className={`flex-1 py-1 rounded-md text-xs font-bold transition-all ${
                    allTimeRevenueAction === 'add'
                      ? 'bg-accent-green text-dark-900'
                      : 'text-gray-400 active:text-white'
                  }`}
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setAllTimeRevenueAction('remove')}
                  className={`flex-1 py-1 rounded-md text-xs font-bold transition-all ${
                    allTimeRevenueAction === 'remove'
                      ? 'bg-red-500 text-white'
                      : 'text-gray-400 active:text-white'
                  }`}
                >
                  Remove
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <span className="text-xl font-bold text-gray-400">₹</span>
                <input
                  type="number"
                  placeholder="Amount"
                  value={allTimeRevenueAmount}
                  onChange={(e) => setAllTimeRevenueAmount(e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-700 rounded-lg p-1.5 text-white placeholder-zinc-500 focus:border-accent-green outline-none font-semibold text-sm"
                  autoFocus
                />
              </div>

              <input
                type="text"
                placeholder="Reason / Description"
                value={allTimeRevenueDescription}
                onChange={(e) => setAllTimeRevenueDescription(e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-700 rounded-lg p-1.5 text-white placeholder-zinc-500 focus:border-accent-green outline-none text-xs"
              />

              <div className="flex space-x-2 pt-1">
                <button
                  onClick={handleUpdateAllTimeRevenue}
                  className="bg-accent-green text-dark-900 px-3 py-1.5 rounded-lg text-xs font-bold active:bg-emerald-400 transition-colors flex-1"
                >
                  Save
                </button>
                <button
                  onClick={() => {
                    setIsEditingAllTimeRevenue(false);
                    setAllTimeRevenueAmount('0');
                    setAllTimeRevenueDescription('');
                  }}
                  className="bg-dark-700 text-gray-300 px-3 py-1.5 rounded-lg text-xs font-medium active:bg-dark-600 transition-colors flex-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div 
              className="flex items-baseline justify-between cursor-pointer group"
              onClick={() => {
                setIsEditingAllTimeRevenue(true);
                setAllTimeRevenueAmount('0');
                setAllTimeRevenueAction('add');
                setAllTimeRevenueDescription('');
              }}
              title="Click to adjust Total Revenue"
            >
              <div>
                <p className="text-3xl font-bold text-emerald-500">₹{(analytics.allTimeRevenue || 0).toFixed(2)}</p>
                <p className="text-xs text-gray-500 mt-1 font-mono">All Days (Net)</p>
              </div>
              <div className="flex items-center space-x-1 text-gray-600 group-active:text-emerald-400 transition-colors text-xs font-medium">
                <Edit2 size={14} />
                <span className="opacity-0 group-active:opacity-100 transition-all">Edit</span>
              </div>
            </div>
          )}
        </div>

        <button onClick={() => setActiveScreen('players')} className="glass-panel p-6 rounded-2xl border-l-4 border-l-accent-blue transform transition-all active:scale-105 text-left">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-gray-400 font-medium">Player Dossiers</h3>
            <div className="p-2 bg-dark-700 rounded-lg text-accent-blue"><Users size={24} /></div>
          </div>
          <p className="text-sm font-semibold text-accent-blue">View and manage player profiles</p>
        </button>

        <button onClick={() => setActiveScreen('unpaid')} className="glass-panel p-6 rounded-2xl border-l-4 border-l-yellow-500 transform transition-all active:scale-105 text-left">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-gray-400 font-medium">All-Time Unpaid</h3>
            <div className="p-2 bg-dark-700 rounded-lg text-yellow-400"><Wallet size={24} /></div>
          </div>
          <p className="text-3xl font-bold text-yellow-400">₹{(analytics.allTimeUnpaid || 0).toFixed(2)}</p>
          <p className="text-xs text-gray-500 mt-1">Across all recorded periods</p>
        </button>
      </div>

      {/* Session History (Editable Revenue) */}
      {showHistory && (
        <div className="glass-panel rounded-2xl p-6 mb-10 border border-dark-700 animate-in fade-in slide-in-from-top-4 duration-300">
          
          {/* Tab Navigation */}
          <div className="flex border-b border-dark-700/60 mb-6">
            <button
              onClick={() => setHistoryTab('daily')}
              className={`px-4 py-2 font-bold text-sm border-b-2 transition-all ${
                historyTab === 'daily' ? 'border-accent-blue text-accent-blue' : 'border-transparent text-gray-400 active:text-white'
              }`}
            >
              Daily Logs ({analyticsDate})
            </button>
            <button
              onClick={() => setHistoryTab('alltime')}
              className={`px-4 py-2 font-bold text-sm border-b-2 transition-all ${
                historyTab === 'alltime' ? 'border-emerald-500 text-emerald-500' : 'border-transparent text-gray-400 active:text-white'
              }`}
            >
              All-Time Logs (Revenue Edits & Expenses)
            </button>
          </div>

          {historyTab === 'daily' ? (
            <div className="w-full">
            {/* Left Column: Session History */}
            <div className="min-w-0">
              <h3 className="text-lg font-bold mb-4 flex items-center">
                <Clock size={20} className="mr-2 text-accent-blue" />
                Session History - {analyticsDate}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-gray-500 text-sm border-b border-dark-700">
                      <th className="pb-3 font-medium w-12 text-gray-500">#</th>
                      <th className="pb-3 font-medium">Station</th>
                      <th className="pb-3 font-medium">Player</th>
                      <th className="pb-3 font-medium">Duration</th>
                      <th className="pb-3 font-medium">Time (Start/End)</th>
                      <th className="pb-3 font-medium text-right">Game Fee</th>
                      <th className="pb-3 font-medium text-right">Cafe Bill</th>
                      <th className="pb-3 font-medium text-center">Payment</th>
                      <th className="pb-3 font-medium text-right">Revenue</th>
                      <th className="pb-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dark-700/50">
                    {analytics.sessions && analytics.sessions.length > 0 ? (
                      analytics.sessions.map((s, index) => (
                        <tr key={s.id} className="text-sm active:bg-dark-700/30 transition-colors">
                          <td className="py-3 text-gray-500 font-mono w-12">{index + 1}</td>
                          <td className="py-3">
                            <span className="font-medium block">{stations.find(st => st.id === s.stationId)?.name || s.stationId}</span>
                            {s.activityName && (
                              <span className="text-xs text-accent-blue block mt-0.5 font-normal">{s.activityName}</span>
                            )}
                          </td>
                          <td className="py-3">
                            {editingSessionNameId === s.id ? (
                              <div className="space-y-1">
                                <input
                                  type="text"
                                  value={sessionNameEditValue}
                                  onChange={(e) => setSessionNameEditValue(e.target.value)}
                                  placeholder="Name"
                                  className="w-24 bg-dark-900 border border-dark-600 rounded px-2 py-1 text-white focus:border-accent-green outline-none block"
                                  autoFocus
                                />
                                <input
                                  type="tel"
                                  value={sessionPhoneEditValue}
                                  onChange={(e) => setSessionPhoneEditValue(e.target.value)}
                                  placeholder="Mobile"
                                  className="w-24 bg-dark-900 border border-dark-600 rounded px-2 py-1 text-white focus:border-accent-green outline-none block"
                                />
                                <div className="flex items-center space-x-2">
                                  <button onClick={() => handleUpdateSessionName(s.id, sessionNameEditValue, sessionPhoneEditValue)} className="text-accent-green active:text-emerald-400 font-bold text-xs">Save</button>
                                  <button onClick={() => setEditingSessionNameId(null)} className="text-gray-500 active:text-white text-xs">Cancel</button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center group/name">
                                <div>
                                  <span className="text-gray-400 block">{s.playerName || 'Guest'}</span>
                                  {s.playerPhone && <span className="text-gray-500 text-xs block">{s.playerPhone}</span>}
                                </div>
                                <button onClick={() => { setEditingSessionNameId(s.id); setSessionNameEditValue(s.playerName || ''); setSessionPhoneEditValue(s.playerPhone || ''); }} className="ml-2 opacity-0 group-hover/name:opacity-100 text-gray-500 active:text-accent-blue transition-opacity self-start"><Edit2 size={12} /></button>
                              </div>
                            )}
                            <div className="flex items-center group/items text-xs mt-1 max-w-[150px]">
                              {s.itemsSummary ? (
                                <span className="truncate text-emerald-400 font-medium" title={s.itemsSummary}>{s.itemsSummary}</span>
                              ) : (
                                <span className="text-gray-500 italic">No snacks</span>
                              )}
                              <button 
                                onClick={() => handleOpenHistorySnackModal(s)} 
                                className="ml-1.5 opacity-0 group-hover/items:opacity-100 text-gray-500 active:text-accent-blue transition-opacity"
                                title="Edit snacks"
                              >
                                <Edit2 size={10} />
                              </button>
                            </div>
                          </td>
                          <td className="py-3 text-gray-400">{Math.round(s.durationMinutes)}m</td>
                          <td className="py-3 text-gray-400 text-xs font-mono">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1">
                                <span className="text-gray-500 text-[10px] uppercase font-semibold w-9">Start:</span>
                                <span className="text-gray-300 font-medium">{new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-gray-500 text-[10px] uppercase font-semibold w-9">End:</span>
                                <span className="text-gray-300 font-medium">{s.endTime ? new Date(s.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}</span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 text-right font-mono">
                            {editingSessionChargesId === s.id ? (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={gameFeeEditValue}
                                onChange={(event) => setGameFeeEditValue(event.target.value)}
                                className="w-24 bg-dark-900 border border-dark-600 rounded px-2 py-1 text-right text-white focus:border-accent-green outline-none"
                                aria-label="Game fee"
                                autoFocus
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const cafeBill = calculateSessionCafeteriaCost(s, snacks);
                                  setEditingSessionChargesId(s.id);
                                  setGameFeeEditValue(Math.max(0, Number(s.totalCost || 0) - cafeBill).toFixed(2));
                                  setCafeBillEditValue(cafeBill.toFixed(2));
                                }}
                                className="inline-flex items-center gap-1 text-gray-300 hover:text-accent-blue"
                                title="Edit game and cafe charges"
                              >
                                ₹{Math.max(0, Number(s.totalCost || 0) - calculateSessionCafeteriaCost(s, snacks)).toFixed(2)}
                                <Edit2 size={12} />
                              </button>
                            )}
                          </td>
                          <td className="py-3 text-right font-mono">
                            {editingSessionChargesId === s.id ? (
                              <div className="flex flex-col items-end gap-1">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={cafeBillEditValue}
                                  onChange={(event) => setCafeBillEditValue(event.target.value)}
                                  className="w-24 bg-dark-900 border border-dark-600 rounded px-2 py-1 text-right text-white focus:border-accent-green outline-none"
                                  aria-label="Cafe bill"
                                />
                                <div className="flex items-center gap-2 text-xs">
                                  <button onClick={() => handleUpdateSessionCharges(s.id)} className="text-accent-green font-bold">Save</button>
                                  <button onClick={() => setEditingSessionChargesId(null)} className="text-gray-500">Cancel</button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const cafeBill = calculateSessionCafeteriaCost(s, snacks);
                                  setEditingSessionChargesId(s.id);
                                  setGameFeeEditValue(Math.max(0, Number(s.totalCost || 0) - cafeBill).toFixed(2));
                                  setCafeBillEditValue(cafeBill.toFixed(2));
                                }}
                                className="inline-flex items-center gap-1 text-gray-300 hover:text-accent-blue"
                                title="Edit game and cafe charges"
                              >
                                ₹{calculateSessionCafeteriaCost(s, snacks).toFixed(2)}
                                <Edit2 size={12} />
                              </button>
                            )}
                          </td>
                          <td className="py-3 text-center">
                            {editingSessionPaymentId === s.id ? (
                              <div className="flex items-center justify-center space-x-1">
                                <select
                                  value={sessionPaymentEditValue}
                                  onChange={(e) => setSessionPaymentEditValue(e.target.value)}
                                  className="bg-dark-900 border border-dark-600 rounded px-1 py-0.5 text-xs text-white outline-none focus:border-accent-green"
                                  autoFocus
                                >
                                  <option value="cash">Cash</option>
                                  <option value="gpay">GPay</option>
                                  <option value="unpaid">Unpaid</option>
                                </select>
                                <button onClick={() => handleUpdateSessionPayment(s.id, sessionPaymentEditValue)} className="text-accent-green active:text-emerald-400 font-bold text-xs px-1">✓</button>
                                <button onClick={() => setEditingSessionPaymentId(null)} className="text-gray-500 active:text-white text-xs px-1">✗</button>
                              </div>
                            ) : (
                              <span 
                                onClick={() => { setEditingSessionPaymentId(s.id); setSessionPaymentEditValue(s.paymentMethod || 'cash'); }}
                                className={`cursor-pointer px-2 py-0.5 rounded text-[11px] font-bold ${
                                  s.paymentMethod === 'gpay' 
                                    ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' 
                                    : s.paymentMethod === 'unpaid' 
                                    ? 'bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 animate-pulse' 
                                    : 'bg-green-500/10 text-green-400 border border-green-500/20'
                                } border`}
                              >
                                {s.paymentMethod === 'gpay' ? 'GPay' : s.paymentMethod === 'unpaid' ? 'Unpaid' : 'Cash'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-right font-mono font-bold">
                            {editingSessionId === s.id ? (
                              <input
                                type="number"
                                value={sessionEditValue}
                                onChange={(e) => setSessionEditValue(e.target.value)}
                                className="w-20 bg-dark-900 border border-dark-600 rounded px-2 py-1 text-right text-white focus:border-accent-green outline-none"
                                autoFocus
                              />
                            ) : (
                              <span className="text-accent-green">₹{(s.totalCost || 0).toFixed(2)}</span>
                            )}
                          </td>
                          <td className="py-3 text-right">
                            {editingSessionId === s.id ? (
                              <div className="flex justify-end space-x-2">
                                <button
                                  onClick={() => handleUpdateSessionCost(s.id, sessionEditValue)}
                                  className="text-accent-green active:text-emerald-400 font-bold"
                                >
                                  Save
                                </button>
                                <button
                                  onClick={() => setEditingSessionId(null)}
                                  className="text-gray-500 active:text-white"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="flex justify-end space-x-3">
                                <button
                                  onClick={() => handlePrintSessionPdf(s)}
                                  className="text-gray-400 hover:text-accent-blue flex items-center gap-1 text-xs"
                                  title="Open this session PDF for printing"
                                  aria-label={`Print PDF for ${s.playerName || 'Guest'} session`}
                                >
                                  <Printer size={16} />
                                  PDF
                                </button>
                                <button
                                  onClick={() => {
                                    setEditingSessionId(s.id);
                                    setSessionEditValue(s.totalCost);
                                  }}
                                  className="text-accent-blue active:text-blue-400 flex items-center"
                                >
                                  Edit
                                </button>
                                <button
                                  onClick={() => handleDeleteSession(s.id)}
                                  className="text-gray-500 active:text-red-400 flex items-center"
                                  title="Delete Session"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="10" className="py-10 text-center text-gray-500 italic">
                          No completed sessions found for this date.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>
          ) : (
            <div className="w-full">
              {/* Left Column: All-Time Revenue Edits */}
              <div className="min-w-0">
                <h3 className="text-lg font-bold mb-4 flex items-center">
                  <Clock size={20} className="mr-2 text-emerald-500" />
                  Revenue Adjustments History
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-gray-500 text-sm border-b border-dark-700">
                        <th className="pb-3 font-medium">Date & Time</th>
                        <th className="pb-3 font-medium">Adjustment</th>
                        <th className="pb-3 font-medium">New Total Value</th>
                        <th className="pb-3 font-medium">Description</th>
                        <th className="pb-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dark-700/50">
                      {analytics.revenueHistory && analytics.revenueHistory.length > 0 ? (
                        analytics.revenueHistory.map((h) => {
                          const dateObj = new Date(h.timestamp);
                          const formattedDate = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
                          const formattedTime = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                          const isEditing = editingHistoryId === h.id;

                          return (
                            <tr key={h.id} className="text-sm active:bg-dark-700/30 transition-colors">
                              <td className="py-3 font-mono text-gray-300">
                                {formattedDate} at {formattedTime}
                              </td>
                              <td className="py-3 font-mono font-bold">
                                {isEditing ? (
                                  <input
                                    type="number"
                                    value={editingHistoryAmount}
                                    onChange={(e) => setEditingHistoryAmount(e.target.value)}
                                    className="w-20 bg-zinc-900 border border-zinc-700 rounded p-1 text-xs text-white placeholder-zinc-500 focus:border-accent-green outline-none"
                                    autoFocus
                                  />
                                ) : (
                                  <span className={h.amount >= 0 ? 'text-green-400' : 'text-red-400'}>
                                    {h.amount >= 0 ? '+' : ''}₹{h.amount.toFixed(2)}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 font-mono font-bold text-accent-blue">
                                {isEditing ? '-' : `₹${(h.newValue || 0).toFixed(2)}`}
                              </td>
                              <td className="py-3 text-gray-400">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editingHistoryDescription}
                                    onChange={(e) => setEditingHistoryDescription(e.target.value)}
                                    className="w-full max-w-[200px] bg-zinc-900 border border-zinc-700 rounded p-1 text-xs text-white placeholder-zinc-500 focus:border-accent-green outline-none"
                                  />
                                ) : (
                                  h.description
                                )}
                              </td>
                              <td className="py-3 text-right">
                                {isEditing ? (
                                  <div className="flex justify-end space-x-2">
                                    <button
                                      onClick={() => handleUpdateHistory(h.id)}
                                      className="text-accent-green active:text-green-400 text-xs font-bold"
                                    >
                                      Save
                                    </button>
                                    <button
                                      onClick={() => setEditingHistoryId(null)}
                                      className="text-gray-500 active:text-white text-xs"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex justify-end space-x-3">
                                    <button
                                      onClick={() => {
                                        setEditingHistoryId(h.id);
                                        setEditingHistoryAmount(h.amount);
                                        setEditingHistoryDescription(h.description);
                                      }}
                                      className="text-accent-blue active:text-blue-400 flex items-center"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      onClick={() => handleDeleteHistory(h.id)}
                                      className="text-gray-500 active:text-red-400 flex items-center"
                                      title="Delete Adjustment"
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan="5" className="py-10 text-center text-gray-500 italic">
                            No manual edits recorded yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}
        </div>
      )}

      {/* Stations Grid */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4 md:gap-0 mt-8">
        <h2 className="text-2xl font-bold flex items-center w-full md:w-auto">
          <Play className="mr-2 text-accent-green" size={24} />
          Active Stations
        </h2>
        <div className="flex flex-wrap items-center gap-2 md:space-x-3 w-full md:w-auto">
          <button onClick={() => { setReturnToExpenseHistory(false); setShowExpenseModal(true); }} className="bg-dark-700 active:bg-dark-600 px-4 py-2 rounded-xl flex items-center font-bold text-sm text-gray-300 transition-colors border border-dark-600">
            <DollarSign size={16} className="mr-1.5 text-red-400" />
            <span>Add Expense</span>
          </button>
          <button onClick={() => setActiveScreen('expenses')} className="bg-dark-700 active:bg-dark-600 px-4 py-2 rounded-xl flex items-center font-bold text-sm text-gray-300 transition-colors border border-dark-600">
            <Coffee size={16} className="mr-1.5 text-amber-500" />
            <span>Expense History</span>
          </button>
          <button onClick={() => handleOpenSnackModal(null)} className="bg-dark-700 active:bg-dark-600 px-4 py-2 rounded-xl flex items-center font-bold text-sm text-gray-300 transition-colors border border-dark-600">
            <Coffee size={16} className="mr-1.5 text-yellow-500" />
            <span>Order Snacks</span>
          </button>
          <button onClick={() => { setSnackManagementError(''); setShowManageSnacks(true); }} className="bg-dark-700 active:bg-dark-600 px-4 py-2 rounded-xl flex items-center font-bold text-sm text-gray-300 transition-colors border border-dark-600">
            <Edit2 size={16} className="mr-1.5 text-accent-blue" />
            <span>Manage Snacks</span>
          </button>
          <button onClick={() => setShowAddStationModal(true)} className="bg-dark-700 active:bg-dark-600 px-4 py-2 rounded-xl flex items-center font-bold text-sm text-gray-300 transition-colors border border-dark-600">
            <Plus size={16} className="mr-1.5" />
            <span>Add Station</span>
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {stations.length === 0 ? (
          <div className="col-span-full text-center py-12 text-gray-500">
            No stations found. Ensure backend is running.
          </div>
        ) : stations.map(station => {
          const isOccupied = station.isOccupied === 1;
          let durationSecs = 0;
          let remainingSecs = 0;
          let isTimeUp = false;
          let totalCost = 0;
          let isPaused = false;

          if (isOccupied && station.activeSession) {
            isPaused = station.activeSession.status === 'paused';
            const start = new Date(station.activeSession.startTime);
            if (isPaused) {
              const pausedAt = new Date(station.activeSession.endTime);
              durationSecs = Math.max(0, (pausedAt - start) / 1000);
            } else {
              durationSecs = Math.max(0, (currentTime - start) / 1000);
            }
            remainingSecs = (station.activeSession.plannedDuration * 60) - durationSecs;
            isTimeUp = remainingSecs <= 0;
            totalCost = station.activeSession.totalCost || 0;
          }

          return (
            <div key={station.id} className={`relative overflow-hidden rounded-3xl p-8 transition-all duration-300 ${isOccupied ? (isTimeUp ? 'bg-gradient-to-br from-dark-800 to-dark-900 border border-red-600 shadow-[0_0_25px_rgba(220,38,38,0.5)]' : 'bg-gradient-to-br from-dark-800 to-dark-900 border border-red-500/30 shadow-[0_0_20px_rgba(239,68,68,0.2)]') : 'glass-panel active:border-accent-green/50'}`}>
              {/* Status Indicator */}
              <div className={`absolute top-0 right-0 w-16 h-16 -mr-8 -mt-8 rounded-full ${isOccupied ? (isTimeUp ? 'bg-red-600 animate-ping' : 'bg-red-500/20') : 'bg-green-500/20'}`}></div>

              <div className="flex justify-between items-start mb-4 relative z-10">
                <div>
                  <h3 className="text-2xl font-bold mb-1">{station.name}</h3>
                  <p className="text-base text-gray-400 uppercase tracking-wider">
                    {formatStationType(station.type)}
                    {isOccupied && station.activeSession?.playerName ? ` - ${station.activeSession.playerName}` : ''}
                    {isOccupied && station.activeSession?.activityName ? ` (${station.activeSession.activityName})` : ''}
                  </p>
                  {isOccupied && station.activeSession?.playerPhone && (
                    <p className="text-xs text-gray-500 normal-case tracking-normal mt-0.5">{station.activeSession.playerPhone}</p>
                  )}
                  {isOccupied && station.activeSession?.activityLog && (
                    <p className="text-xs text-purple-400/80 mt-1 normal-case tracking-normal" title={station.activeSession.activityLog}>
                      Games: {station.activeSession.activityLog}, {station.activeSession.activityName} (current)
                    </p>
                  )}
                </div>
                <div className="flex items-center space-x-2">
                  {!isOccupied && (
                    <button onClick={() => handleRemoveStation(station.id)} className="text-gray-500 active:text-red-400 transition-colors p-1" title="Remove Station">
                      <Trash2 size={16} />
                    </button>
                  )}
                  <div className={`px-3 py-1 rounded-full text-xs font-bold flex items-center ${isOccupied ? (isPaused ? 'bg-orange-500/20 text-orange-400' : isTimeUp ? 'bg-red-600 text-white animate-pulse' : 'bg-red-500/20 text-red-400') : 'bg-green-500/20 text-green-400'}`}>
                    <div className={`w-2 h-2 rounded-full mr-2 ${isOccupied ? (isPaused ? 'bg-orange-400' : isTimeUp ? 'bg-white' : 'bg-red-400 animate-pulse') : 'bg-green-400'}`}></div>
                    {isOccupied ? (isPaused ? 'PAUSED' : isTimeUp ? 'TIME UP' : 'OCCUPIED') : 'AVAILABLE'}
                  </div>
                </div>
              </div>

              {isOccupied ? (
                <div className="mt-6 space-y-4 relative z-10">
                  <div className="flex justify-between items-center bg-dark-900/50 p-4 rounded-2xl border border-dark-700">
                    <div className="flex items-center text-gray-300">
                      <Clock size={20} className={`mr-2 ${isTimeUp ? 'text-red-500' : 'text-accent-blue'}`} />
                      <span className={`font-mono ${isTimeUp ? 'text-red-500 font-bold' : ''}`}>
                        {isTimeUp ? '+' : ''}{Math.floor(Math.abs(remainingSecs) / 3600)}h {Math.floor((Math.abs(remainingSecs) % 3600) / 60)}m {Math.floor(Math.abs(remainingSecs) % 60)}s {isTimeUp ? 'over' : 'left'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-xs text-gray-500 block">Duration: {station.activeSession.plannedDuration}m</span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center pt-2">
                    <span className="text-gray-400">Total Cost</span>
                    {editingCostStationId === station.id ? (
                      <div className="flex items-center space-x-2">
                        <span className="text-3xl font-bold text-accent-red">₹</span>
                        <input
                          type="number"
                          value={editCostValue}
                          onChange={(e) => setEditCostValue(e.target.value)}
                          className="w-20 bg-dark-900 border border-dark-700 rounded-lg p-1 text-white focus:border-accent-green outline-none text-right font-bold text-xl"
                        />
                        <button onClick={() => handleUpdateCost(station.id)} className="bg-accent-green text-dark-900 px-2 py-1 rounded text-xs font-bold active:bg-emerald-400">Save</button>
                        <button onClick={() => setEditingCostStationId(null)} className="text-gray-500 active:text-white px-2 py-1 rounded text-xs">Cancel</button>
                      </div>
                    ) : (
                      <div className="flex items-center space-x-2 cursor-pointer group" onClick={() => {
                        setEditingCostStationId(station.id);
                        setEditCostValue(totalCost);
                      }} title="Edit Cost">
                        <span className="text-2xl font-bold text-accent-red group-active:text-red-400 transition-colors">₹{totalCost.toFixed(2)}</span>
                        <span className="text-gray-600 group-active:text-gray-300 opacity-0 group-active:opacity-100 transition-all text-xs">Edit</span>
                      </div>
                    )}
                  </div>

                  {(() => {
                    const cafeCost = calculateSessionCafeteriaCost(station.activeSession, snacks);
                    const gameCost = Math.max(0, totalCost - cafeCost);
                    return (
                      <div className="flex justify-between items-center text-xs bg-dark-900/40 px-4 py-2 rounded-xl text-gray-400 border border-dark-700/50">
                        <span>Gameplay: <strong className="text-white">₹{gameCost.toFixed(2)}</strong></span>
                        <span>Cafeteria: <strong className="text-yellow-500 font-bold">₹{cafeCost.toFixed(2)}</strong></span>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-3 gap-2.5 mt-6">
                    <button
                      onClick={() => handleOpenSnackModal(station)}
                      className="bg-yellow-500/10 active:bg-yellow-500/20 text-yellow-500 border border-yellow-500/30 py-3.5 rounded-2xl font-bold transition-all flex flex-col justify-center items-center text-xs space-y-1"
                      title="Add Snacks/Drinks"
                    >
                      <Coffee size={18} />
                      <span>ADD SNACKS</span>
                    </button>
                    <button
                      onClick={() => {
                        setSelectedStation(station);
                        setNewGameActivityId('');
                        setShowAddGameModal(true);
                      }}
                      className="bg-purple-500/10 active:bg-purple-500/20 text-purple-400 border border-purple-500/30 py-3.5 rounded-2xl font-bold transition-all flex flex-col justify-center items-center text-xs space-y-1"
                      title="Play Another Game"
                    >
                      <Gamepad2 size={18} />
                      <span>ADD GAME</span>
                    </button>
                    <button
                      onClick={() => {
                        setSelectedStation(station);
                        setExtendMinutes('15');
                        setShowExtendModal(true);
                      }}
                      className="bg-blue-500/10 active:bg-blue-500/20 text-blue-400 border border-blue-500/30 py-3.5 rounded-2xl font-bold transition-all flex flex-col justify-center items-center text-xs space-y-1"
                    >
                      <Clock size={18} />
                      <span>EXTEND</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    <button
                      onClick={() => handleCancelSession(station.id)}
                      className="bg-gray-500/10 active:bg-gray-500/20 text-gray-400 border border-gray-500/30 py-3 rounded-xl font-bold transition-all flex flex-col justify-center items-center text-xs group"
                      title="Cancel Session"
                    >
                      <Trash2 size={16} className="mb-1 group-active:scale-110 transition-transform" />
                      <span>CANCEL</span>
                    </button>
                    {isPaused ? (
                      <button
                        onClick={() => handleResumeSession(station.id)}
                        className="bg-orange-500/10 active:bg-orange-500/20 text-orange-400 border border-orange-500/30 py-3 rounded-xl font-bold transition-all flex flex-col justify-center items-center text-xs group"
                      >
                        <Play size={16} className="mb-1 group-active:scale-110 transition-transform" fill="currentColor" />
                        <span>RESUME</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => handlePauseSession(station.id)}
                        className="bg-orange-500/10 active:bg-orange-500/20 text-orange-400 border border-orange-500/30 py-3 rounded-xl font-bold transition-all flex flex-col justify-center items-center text-xs group"
                      >
                        <Pause size={16} className="mb-1 group-active:scale-110 transition-transform" fill="currentColor" />
                        <span>PAUSE</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setCheckoutStation(station);
                        setCheckoutPaymentMethod('cash');
                        setCheckoutError('');
                        setShowCheckoutModal(true);
                      }}
                      className="bg-red-500/10 active:bg-red-500/20 text-red-400 border border-red-500/30 py-3 rounded-xl font-bold transition-all flex flex-col justify-center items-center text-xs group"
                    >
                      <Square size={16} className="mb-1 group-active:scale-110 transition-transform" fill="currentColor" />
                      <span>STOP</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-6 pt-10 relative z-10">
                  <button
                    onClick={() => {
                      setSelectedStation(station);
                      setSelectedActivity('');
                      setPlayerName('');
                      setPlayerPhone('');
                      setShowModal(true);
                    }}
                    className="w-full bg-accent-green active:bg-emerald-400 text-dark-900 py-4 rounded-2xl font-bold transition-all shadow-[0_0_20px_rgba(16,185,129,0.4)] active:shadow-[0_0_30px_rgba(16,185,129,0.6)] flex justify-center items-center group"
                  >
                    <Play size={18} className="mr-2 group-active:scale-110 transition-transform" fill="currentColor" />
                    START SESSION
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Start Session Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-4 sm:p-6 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h2 className="text-xl sm:text-2xl font-bold mb-1">Start Session</h2>
            <p className="text-gray-400 mb-3 text-xs sm:text-sm">Select activity for <span className="text-white font-semibold">{selectedStation?.name}</span></p>

            <div className="mb-3 space-y-2">
              <input type="text" placeholder="Player Name (Optional)" value={playerName} onChange={e => setPlayerName(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-2.5 text-sm text-white focus:border-accent-green outline-none transition-colors" />
              <input type="tel" placeholder="Mobile Number (Optional)" value={playerPhone} onChange={e => setPlayerPhone(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-2.5 text-sm text-white focus:border-accent-green outline-none transition-colors" />
            </div>

            <div className="space-y-3 mb-4 flex-1 overflow-y-auto min-h-[35vh] max-h-[45vh] pr-2 custom-scrollbar">
              {activities
                .filter(act => act.category === selectedStation?.type)
                .map(act => (
                  <label key={act.id} className={`block cursor-pointer p-3 rounded-xl border transition-all ${selectedActivity === act.id ? 'border-accent-green bg-accent-green/10' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center">
                        <input
                          type="radio"
                          name="activity"
                          value={act.id}
                          checked={selectedActivity === act.id}
                          onChange={(e) => setSelectedActivity(e.target.value)}
                          className="mr-3 accent-accent-green w-4 h-4"
                        />
                        <span className="font-medium text-base sm:text-lg">{act.name}</span>
                      </div>
                      <div className="text-right">
                        <span className="text-accent-green font-bold block text-sm sm:text-base">₹{act.price}</span>
                        <span className="text-[11px] text-gray-500 font-normal">{act.durationMinutes}m</span>
                      </div>
                    </div>
                  </label>
                ))}
            </div>

            <div className="flex space-x-3 pt-3 border-t border-dark-700/60">
              <button
                onClick={() => setShowModal(false)}
                className="flex-1 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleStartSession}
                disabled={!selectedActivity}
                className="flex-1 py-2.5 rounded-xl font-bold bg-accent-green active:bg-emerald-400 text-dark-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
              >
                Start Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Extend Session Modal */}
      {showExtendModal && (() => {
        const originalActivity = selectedStation?.activeSession ? activities.find(a => a.id === selectedStation.activeSession.activityId) : null;
        let calculatedCost = 0;
        if (originalActivity && originalActivity.durationMinutes > 0) {
          calculatedCost = (originalActivity.price / originalActivity.durationMinutes) * Number(extendMinutes || 0);
        }

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
            <div className="bg-dark-800 border border-dark-700 rounded-2xl p-4 sm:p-6 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
              <h2 className="text-xl sm:text-2xl font-bold mb-1">Extend Session</h2>
              <p className="text-gray-400 mb-4 text-xs sm:text-sm">Add minutes to <span className="text-white font-semibold">{selectedStation?.name}</span></p>

              <div className="space-y-4 mb-6 flex-1 overflow-y-auto">
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">Minutes to add</label>
                  <input
                    type="number"
                    value={extendMinutes}
                    onChange={(e) => setExtendMinutes(e.target.value)}
                    className="w-full bg-dark-900 border border-dark-700 rounded-xl p-2.5 text-sm text-white focus:border-accent-green outline-none transition-colors"
                    min="1"
                  />
                </div>

                <div className="flex justify-between items-center bg-dark-900/50 p-3.5 rounded-xl border border-dark-700">
                  <span className="text-gray-400 text-sm">Additional Cost</span>
                  <span className="text-xl font-bold text-blue-400">₹{calculatedCost.toFixed(2)}</span>
                </div>
              </div>

              <div className="flex space-x-3 pt-3 border-t border-dark-700/60">
                <button
                  onClick={() => setShowExtendModal(false)}
                  className="flex-1 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
                >
                  Cancel
                </button>
                <button
                  onClick={handleExtendSession}
                  disabled={!extendMinutes || Number(extendMinutes) <= 0}
                  className="flex-1 py-2.5 rounded-xl font-bold bg-blue-500 active:bg-blue-400 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                >
                  Extend
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Add Game Modal */}
      {showAddGameModal && (() => {
        const activeSession = selectedStation?.activeSession;
        let elapsedMinutes = 0;
        if (activeSession) {
          const start = new Date(activeSession.startTime);
          if (activeSession.status === 'paused') {
            const pausedAt = new Date(activeSession.endTime);
            elapsedMinutes = Math.max(0, (pausedAt - start) / 1000 / 60);
          } else {
            elapsedMinutes = Math.max(0, (currentTime - start) / 1000 / 60);
          }
        }
        const overageMinutes = Math.max(0, elapsedMinutes - (activeSession?.plannedDuration || 0));
        const candidateActivity = activities.find(a => a.id === newGameActivityId);

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
            <div className="bg-dark-800 border border-dark-700 rounded-2xl p-4 sm:p-6 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
              <h2 className="text-xl sm:text-2xl font-bold mb-1">Play Another Game</h2>
              <p className="text-gray-400 mb-3 text-xs sm:text-sm">Switch <span className="text-white font-semibold">{selectedStation?.name}</span> to a new game. The current cost is kept and the new game's price is added on top.</p>

              {overageMinutes > 0 && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3 text-xs sm:text-sm text-red-400">
                  {Math.round(overageMinutes)}m over the current game's time will be deducted from the new game's duration.
                </div>
              )}

              <div className="space-y-3 mb-4 flex-1 overflow-y-auto min-h-[35vh] max-h-[45vh] pr-2 custom-scrollbar">
                {activities
                  .filter(act => act.category === selectedStation?.type)
                  .map(act => {
                    const previewDuration = Math.round(Math.max(0, act.durationMinutes - overageMinutes));
                    return (
                      <label key={act.id} className={`block cursor-pointer p-3 rounded-xl border transition-all ${newGameActivityId === act.id ? 'border-purple-400 bg-purple-400/10' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center">
                            <input
                              type="radio"
                              name="newGameActivity"
                              value={act.id}
                              checked={newGameActivityId === act.id}
                              onChange={(e) => setNewGameActivityId(e.target.value)}
                              className="mr-3 accent-purple-400 w-4 h-4"
                            />
                            <span className="font-medium text-base sm:text-lg">{act.name}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-purple-400 font-bold block text-sm sm:text-base">+₹{act.price}</span>
                            <span className="text-[11px] text-gray-500 font-normal">
                              {overageMinutes > 0 ? `${previewDuration}m (of ${act.durationMinutes}m)` : `${act.durationMinutes}m`}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
              </div>

              {candidateActivity && (
                <div className="flex justify-between items-center bg-dark-900/50 p-3.5 rounded-xl border border-dark-700 mb-3">
                  <span className="text-gray-400 text-sm">New Total Cost</span>
                  <span className="text-xl font-bold text-purple-400">₹{((activeSession?.totalCost || 0) + candidateActivity.price).toFixed(2)}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-3 border-t border-dark-700/60">
                <button
                  onClick={() => setShowAddGameModal(false)}
                  className="flex-1 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
                >
                  Cancel
                </button>
                <button
                  onClick={handleAddGame}
                  disabled={!newGameActivityId}
                  className="flex-1 py-2.5 rounded-xl font-bold bg-purple-500 active:bg-purple-400 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                >
                  Start Game
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Snack Modal */}
      {showSnackModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-6 max-w-2xl w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h2 className="text-2xl font-bold mb-2 flex items-center">
              <Coffee className="mr-2 text-yellow-500" />
              {isStandaloneSnack ? 'Standalone Cafe Order' : `Add Snacks to ${selectedStation?.name}`}
            </h2>

            <div className="mb-4 mt-2 space-y-2">
              <input type="text" placeholder="Customer Name (Optional)" value={playerName} onChange={e => setPlayerName(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-3 text-white focus:border-accent-green outline-none transition-colors" />
              <input type="tel" placeholder="Mobile Number (Optional)" value={playerPhone} onChange={e => setPlayerPhone(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-3 text-white focus:border-accent-green outline-none transition-colors" />
            </div>

            {isStandaloneSnack && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-400 mb-2">Payment Method</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    onClick={() => setStandalonePaymentMethod('cash')}
                    className={`py-3 rounded-xl font-bold border transition-all text-xs ${standalonePaymentMethod === 'cash' ? 'border-accent-green bg-accent-green/10 text-accent-green' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                  >
                    Cash
                  </button>
                  <button
                    onClick={() => setStandalonePaymentMethod('gpay')}
                    className={`py-3 rounded-xl font-bold border transition-all text-xs ${standalonePaymentMethod === 'gpay' ? 'border-accent-green bg-accent-green/10 text-accent-green' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                  >
                    GPay
                  </button>
                  <button
                    onClick={() => setStandalonePaymentMethod('unpaid')}
                    className={`py-3 rounded-xl font-bold border transition-all text-xs ${standalonePaymentMethod === 'unpaid' ? 'border-yellow-500/50 bg-yellow-500/10 text-yellow-500' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                  >
                    Unpaid
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-6 min-h-[35vh] max-h-[55vh]">
              {SNACK_CATEGORIES.map(cat => {
                const categorySnacks = snacks.filter(s => s.category === cat.key);
                if (categorySnacks.length === 0) return null;
                return (
                  <div key={cat.key}>
                    <button type="button" onClick={() => setActiveAddCategory(prev => prev === cat.key ? null : cat.key)} className="w-full flex justify-between items-center text-lg font-bold text-gray-400 mb-3 capitalize border-b border-dark-700 pb-2 hover:text-white transition-colors text-left"><span>{cat.label}</span>{activeAddCategory === cat.key ? <ChevronDown size={20} /> : <ChevronRight size={20} />}</button>
                    {activeAddCategory === cat.key && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {categorySnacks.map(snack => {
                          const qty = snackQuantities[snack.id] || 0;
                          return (
                            <div key={snack.id} className="bg-dark-900/50 border border-dark-700 rounded-xl p-3 flex justify-between items-center">
                              <div>
                                <span className="font-medium block">{snack.name}</span>
                                <span className="text-accent-green text-sm font-bold">₹{snack.price}</span>
                              </div>
                              <div className="flex items-center space-x-3 bg-dark-800 rounded-lg p-1 border border-dark-600">
                                <button onClick={() => handleUpdateSnackQuantity(snack.id, -1)} className="w-8 h-8 flex items-center justify-center rounded bg-dark-700 active:bg-dark-600 text-white font-bold transition-colors">-</button>
                                <span className="w-4 text-center font-bold text-sm">{qty}</span>
                                <button onClick={() => handleUpdateSnackQuantity(snack.id, 1)} className="w-8 h-8 flex items-center justify-center rounded bg-dark-700 active:bg-dark-600 text-white font-bold transition-colors">+</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-6 pt-4 border-t border-dark-700 flex justify-between items-center">
              <div>
                <span className="text-gray-400 block text-sm">Total Amount</span>
                <span className="text-3xl font-bold text-accent-green">
                  ₹{Object.entries(snackQuantities).reduce((total, [id, qty]) => total + (snacks.find(s => s.id === id)?.price || 0) * qty, 0).toFixed(2)}
                </span>
              </div>
              <div className="flex space-x-3">
                <button onClick={() => setShowSnackModal(false)} className="px-6 py-3 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors">Cancel</button>
                <button onClick={handleCheckoutSnacks} disabled={Object.values(snackQuantities).every(q => q === 0)} className="px-8 py-3 rounded-xl font-bold bg-yellow-500 active:bg-yellow-400 text-dark-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center">
                  <DollarSign size={18} className="mr-1" /> Checkout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit History Snack Items Modal */}
      {showHistorySnackModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-6 max-w-2xl w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h2 className="text-2xl font-bold mb-2 flex items-center">
              <Coffee className="mr-2 text-yellow-500" />
              Edit Cafeteria Items for {editingHistorySession?.playerName || 'Guest'}
            </h2>
            <p className="text-gray-400 text-xs mb-4">
              Station: <span className="text-white font-semibold">{stations.find(st => st.id === editingHistorySession?.stationId)?.name || editingHistorySession?.stationId}</span>
            </p>

            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-6 min-h-[35vh] max-h-[55vh]">
              {SNACK_CATEGORIES.map(cat => {
                const categorySnacks = snacks.filter(s => s.category === cat.key);
                if (categorySnacks.length === 0) return null;
                return (
                  <div key={cat.key}>
                    <button type="button" onClick={() => setActiveEditCategory(prev => prev === cat.key ? null : cat.key)} className="w-full flex justify-between items-center text-lg font-bold text-gray-400 mb-3 capitalize border-b border-dark-700 pb-2 hover:text-white transition-colors text-left"><span>{cat.label}</span>{activeEditCategory === cat.key ? <ChevronDown size={20} /> : <ChevronRight size={20} />}</button>
                    {activeEditCategory === cat.key && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {categorySnacks.map(snack => {
                          const qty = historySnackQuantities[snack.id] || 0;
                          return (
                            <div key={snack.id} className="bg-dark-900/50 border border-dark-700 rounded-xl p-3 flex justify-between items-center">
                              <div>
                                <span className="font-medium block">{snack.name}</span>
                                <span className="text-accent-green text-sm font-bold">₹{snack.price}</span>
                              </div>
                              <div className="flex items-center space-x-3 bg-dark-800 rounded-lg p-1 border border-dark-600">
                                <button onClick={() => handleUpdateHistorySnackQuantity(snack.id, -1)} className="w-8 h-8 flex items-center justify-center rounded bg-dark-700 active:bg-dark-600 text-white font-bold transition-colors">-</button>
                                <span className="w-4 text-center font-bold text-sm">{qty}</span>
                                <button onClick={() => handleUpdateHistorySnackQuantity(snack.id, 1)} className="w-8 h-8 flex items-center justify-center rounded bg-dark-700 active:bg-dark-600 text-white font-bold transition-colors">+</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-6 pt-4 border-t border-dark-700 flex justify-between items-center">
              <div>
                <span className="text-gray-400 block text-sm">Cafeteria Total</span>
                <span className="text-3xl font-bold text-accent-green">
                  ₹{Object.entries(historySnackQuantities).reduce((total, [id, qty]) => total + (snacks.find(s => s.id === id)?.price || 0) * qty, 0).toFixed(2)}
                </span>
              </div>
              <div className="flex space-x-3">
                <button onClick={() => setShowHistorySnackModal(false)} className="px-6 py-3 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors">Cancel</button>
                <button onClick={handleSaveHistorySnacks} className="px-8 py-3 rounded-xl font-bold bg-yellow-500 active:bg-yellow-400 text-dark-900 transition-colors flex items-center">
                  <DollarSign size={18} className="mr-1" /> Save Items
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showManageSnacks && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-5 sm:p-6 max-w-2xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold">Manage Snack Menu</h2>
                <p className="text-gray-400 text-sm mt-1">Add items, update prices, or remove snacks.</p>
              </div>
              <button onClick={() => { setShowManageSnacks(false); setEditingSnackId(null); setSnackManagementError(''); }} className="text-gray-400 hover:text-white text-xl" aria-label="Close snack manager">×</button>
            </div>

            <form onSubmit={handleSaveSnack} className="rounded-xl border border-dark-700 bg-dark-900/50 p-4 mb-5">
              <h3 className="font-semibold mb-3">{editingSnackId ? 'Edit Snack' : 'Add Snack'}</h3>
              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Snack name"
                  value={snackDraft.name}
                  onChange={event => setSnackDraft({ ...snackDraft, name: event.target.value })}
                  className="bg-dark-800 border border-dark-700 rounded-lg p-2.5 text-sm text-white outline-none focus:border-accent-green"
                />
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  placeholder="Price (₹)"
                  value={snackDraft.price}
                  onChange={event => setSnackDraft({ ...snackDraft, price: event.target.value })}
                  className="bg-dark-800 border border-dark-700 rounded-lg p-2.5 text-sm text-white outline-none focus:border-accent-green"
                />
                <select
                  value={snackDraft.category}
                  onChange={event => setSnackDraft({ ...snackDraft, category: event.target.value })}
                  className="bg-dark-800 border border-dark-700 rounded-lg p-2.5 text-sm text-white outline-none focus:border-accent-green"
                >
                  {SNACK_CATEGORIES.map(category => <option key={category.key} value={category.key}>{category.label}</option>)}
                </select>
              </div>
              {snackManagementError && <p role="alert" className="text-sm text-red-400 mt-3">{snackManagementError}</p>}
              <div className="flex justify-end gap-2 mt-3">
                {editingSnackId && (
                  <button type="button" onClick={() => { setEditingSnackId(null); setSnackDraft({ name: '', price: '', category: 'drinks' }); setSnackManagementError(''); }} className="px-3 py-2 rounded-lg border border-dark-600 text-gray-300 text-sm">
                    Cancel edit
                  </button>
                )}
                <button type="submit" className="px-4 py-2 rounded-lg bg-accent-green text-dark-900 font-bold text-sm">
                  <Plus size={15} className="inline mr-1" />{editingSnackId ? 'Save Changes' : 'Add Snack'}
                </button>
              </div>
            </form>

            <div className="space-y-2">
              {snacks.length === 0 ? (
                <p className="py-8 text-center text-gray-500">No snacks in the menu.</p>
              ) : snacks.map(snack => (
                <div key={snack.id} className="flex items-center gap-3 rounded-xl border border-dark-700 bg-dark-900/40 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{snack.name}</p>
                    <p className="text-xs text-gray-500">{SNACK_CATEGORIES.find(category => category.key === snack.category)?.label || snack.category}</p>
                  </div>
                  <span className="font-bold text-accent-green">₹{Number(snack.price).toFixed(2)}</span>
                  <button
                    type="button"
                    title={`Edit ${snack.name}`}
                    onClick={() => { setEditingSnackId(snack.id); setSnackDraft({ name: snack.name, price: String(snack.price), category: snack.category }); setSnackManagementError(''); }}
                    className="p-2 text-gray-400 hover:text-accent-blue"
                  ><Edit2 size={16} /></button>
                  <button
                    type="button"
                    title={`Remove ${snack.name}`}
                    onClick={() => handleDeleteSnack(snack)}
                    className="p-2 text-gray-400 hover:text-red-400"
                  ><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add Station Modal */}
      {showAddStationModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-4 sm:p-6 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h2 className="text-xl sm:text-2xl font-bold mb-1">Add New Station</h2>
            <p className="text-gray-400 mb-4 text-xs sm:text-sm">Create a new gaming station for the dashboard</p>

            <div className="mb-4 space-y-3 flex-1 overflow-y-auto">
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-400 mb-1">Station Name</label>
                <input type="text" placeholder="e.g. PS5 - 3" value={newStationName} onChange={e => setNewStationName(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-2.5 text-sm text-white focus:border-accent-green outline-none transition-colors" />
              </div>

              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-400 mb-1">Station Type</label>
                <select value={newStationType} onChange={e => setNewStationType(e.target.value)} className="w-full bg-dark-900 border border-dark-700 rounded-xl p-2.5 text-sm text-white focus:border-accent-green outline-none transition-colors">
                  <option value="console">PS</option>
                  <option value="pc">PC</option>
                  <option value="steering_wheel">Steering Wheel</option>
                  <option value="table_5x10">Table 5x10</option>
                  <option value="table_6x12">Table 6x12</option>
                  <option value="table_xingpai_6x12">Xing Pai 6x12</option>
                </select>
              </div>
            </div>

            <div className="flex space-x-3 pt-3 border-t border-dark-700/60">
              <button
                onClick={() => setShowAddStationModal(false)}
                className="flex-1 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleAddStation}
                disabled={!newStationName}
                className="flex-1 py-2.5 rounded-xl font-bold bg-accent-green active:bg-emerald-400 text-dark-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
              >
                Add Station
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Checkout Session Modal */}
      {showCheckoutModal && checkoutStation && (() => {
        const session = checkoutStation.activeSession;
        if (!session) return null;
        const start = new Date(session.startTime);
        const atPaused = session.status === 'paused';
        const end = atPaused ? new Date(session.endTime) : currentTime;
        const timestampsValid = Number.isFinite(start.getTime())
          && Number.isFinite(end.getTime())
          && end >= start;
        const durationInMinutes = timestampsValid ? (end - start) / 60000 : 0;
        const cost = Number(session.totalCost);
        const costValid = session.totalCost !== null
          && session.totalCost !== undefined
          && Number.isFinite(cost)
          && cost >= 0;
        const checkoutValid = timestampsValid && costValid;
        const cafeCost = session.cafeteriaCost === null || session.cafeteriaCost === undefined
          ? null
          : Number(session.cafeteriaCost);
        const cafeCostValid = cafeCost === null || (Number.isFinite(cafeCost) && cafeCost >= 0 && cafeCost <= cost);
        const gameCost = cafeCostValid && cafeCost !== null ? cost - cafeCost : cost;

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
            <div className="bg-dark-800 border border-dark-700 rounded-2xl p-4 sm:p-6 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
              <h2 className="text-xl sm:text-2xl font-bold mb-1">Review invoice</h2>
              <p className="text-gray-400 mb-4 text-xs sm:text-sm"><span className="text-white font-semibold">GameZone</span> · Review the session charges before checking out <span className="text-white font-semibold">{checkoutStation.name}</span>.</p>

              <div className="space-y-4 mb-4 flex-1 overflow-y-auto">
                <div className="bg-dark-900/50 p-3.5 rounded-xl border border-dark-700 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-400">Player</span>
                    <span className="text-white font-bold">
                      {session.playerName || 'Guest'}
                      {session.playerPhone && <span className="text-gray-500 font-normal ml-2">{session.playerPhone}</span>}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-gray-400">Session</span>
                    <span className="text-white text-right">{session.activityName || 'Game session'}{session.activityLog ? ` · ${session.activityLog}` : ''} · {checkoutStation.name}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-gray-400">Start</span>
                    <span className="text-white text-right">{formatInvoiceTimestamp(session.startTime)}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-gray-400">End</span>
                    <span className="text-white text-right">{timestampsValid ? formatInvoiceTimestamp(end) : 'Not available'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Duration</span>
                    <span className="text-white font-bold">{timestampsValid ? `${durationInMinutes.toFixed(2)} mins` : 'Not available'}</span>
                  </div>
                  <div className="pt-2 border-t border-dark-700 space-y-1">
                    {cafeCostValid && cafeCost !== null ? (
                      <>
                        <div className="flex justify-between gap-3"><span className="text-gray-400">Games & activities</span><span>{`₹${gameCost.toFixed(2)}`}</span></div>
                        <div className="flex justify-between gap-3"><span className="text-gray-400">Cafeteria{session.itemsSummary ? ` · ${session.itemsSummary}` : ''}</span><span>{`₹${cafeCost.toFixed(2)}`}</span></div>
                      </>
                    ) : (
                      <>
                        <div className="flex justify-between gap-3"><span className="text-gray-400">Recorded session charges</span><span>{costValid ? `₹${cost.toFixed(2)}` : 'Unavailable'}</span></div>
                        {session.itemsSummary && <p className="text-xs text-gray-500">Recorded items: {session.itemsSummary}</p>}
                      </>
                    )}
                    <div className="flex justify-between text-xs text-gray-500"><span>Discount</span><span>₹0.00</span></div>
                    <div className="flex justify-between text-xs text-gray-500"><span>Tax</span><span>₹0.00</span></div>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-dark-700">
                    <span className="text-gray-400 text-base">Total due</span>
                    <span className="text-xl font-bold text-accent-green">{costValid ? `₹${cost.toFixed(2)}` : 'Unavailable'}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-400">Payment status</span>
                    <span className={checkoutPaymentMethod === 'unpaid' ? 'text-yellow-400' : 'text-accent-green'}>
                      {checkoutPaymentMethod === 'unpaid' ? 'Unpaid' : 'Paid'}
                    </span>
                  </div>
                </div>
                {(!checkoutValid || !cafeCostValid) && (
                  <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                    {!timestampsValid
                      ? 'The session has missing or invalid start/end times. It cannot be invoiced until the session data is corrected.'
                      : !costValid
                        ? 'The recorded session total is missing or invalid. Checkout is disabled to prevent an incorrect charge.'
                        : 'The recorded cafeteria total is inconsistent with the session total. Checkout is disabled until the session data is corrected.'}
                  </p>
                )}
                {checkoutError && <p role="alert" className="text-sm text-red-300">{checkoutError}</p>}

                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-2">Payment Method</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      disabled={checkoutSubmitting}
                      onClick={() => setCheckoutPaymentMethod('cash')}
                      className={`py-2.5 rounded-xl font-bold border transition-all text-xs ${checkoutPaymentMethod === 'cash' ? 'border-accent-green bg-accent-green/10 text-accent-green' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                    >
                      Cash
                    </button>
                    <button
                      disabled={checkoutSubmitting}
                      onClick={() => setCheckoutPaymentMethod('gpay')}
                      className={`py-2.5 rounded-xl font-bold border transition-all text-xs ${checkoutPaymentMethod === 'gpay' ? 'border-accent-green bg-accent-green/10 text-accent-green' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                    >
                      GPay
                    </button>
                    <button
                      disabled={checkoutSubmitting}
                      onClick={() => setCheckoutPaymentMethod('unpaid')}
                      className={`py-2.5 rounded-xl font-bold border transition-all text-xs ${checkoutPaymentMethod === 'unpaid' ? 'border-yellow-500/50 bg-yellow-500/10 text-yellow-500' : 'border-dark-700 bg-dark-900/50 active:border-gray-500'}`}
                    >
                      Unpaid
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex space-x-3 pt-3 border-t border-dark-700/60">
                <button
                  disabled={checkoutSubmitting}
                  onClick={() => { setShowCheckoutModal(false); setCheckoutStation(null); setCheckoutError(''); }}
                  className="flex-1 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
                >
                  Cancel
                </button>
                <button
                  disabled={!checkoutValid || !cafeCostValid || checkoutSubmitting}
                  onClick={async () => {
                    setCheckoutSubmitting(true);
                    setCheckoutError('');
                    try {
                      await handleStopSession(
                        checkoutStation.id,
                        session.id,
                        checkoutPaymentMethod,
                        checkoutPaymentMethod === 'unpaid' ? cost : 0
                      );
                      setShowCheckoutModal(false);
                      setCheckoutStation(null);
                    } catch (error) {
                      setCheckoutError(error.message || 'Unable to complete checkout.');
                    } finally {
                      setCheckoutSubmitting(false);
                    }
                  }}
                  className="flex-1 py-2.5 rounded-xl font-bold bg-accent-green active:bg-emerald-400 text-dark-900 transition-colors text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {checkoutSubmitting ? 'Saving invoice…' : 'Confirm checkout'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Export Reports Modal */}
      {showExportModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-8 max-w-4xl w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto custom-scrollbar flex flex-col">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h2 className="text-2xl font-bold flex items-center">
                  <Download className="mr-2 text-blue-400" /> Export Data & Reports
                </h2>
                <p className="text-gray-400 text-sm mt-1">Download sessions history and cafeteria sales reports</p>
              </div>
              <button
                onClick={() => setShowExportModal(false)}
                className="text-gray-500 active:text-white font-bold text-2xl"
              >
                &times;
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              {/* Daily Report Section */}
              <div className="bg-dark-900/50 p-6 rounded-2xl border border-dark-700">
                <h3 className="text-lg font-bold text-accent-green mb-4 flex items-center">
                  <Clock size={18} className="mr-2 text-accent-green" /> Daily Report ({analyticsDate})
                </h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-xs text-gray-500 font-semibold block mb-2">SESSIONS & GAMEPLAY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => exportToCSV(analytics.sessions || [], `gamezone_sessions_${analyticsDate}.csv`)}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => exportToTXT(analytics.sessions || [], `Daily Session History (${analyticsDate})`, `gamezone_sessions_${analyticsDate}.txt`, analytics.expenses || [])}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA SALES SUMMARY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => {
                          const sales = getCafeteriaSalesReport(analytics.sessions || []);
                          exportCafeteriaToCSV(sales, `gamezone_cafeteria_sales_${analyticsDate}.csv`);
                        }}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => {
                          const sales = getCafeteriaSalesReport(analytics.sessions || []);
                          exportCafeteriaToTXT(sales, `Daily Cafeteria Sales (${analyticsDate})`, `gamezone_cafeteria_sales_${analyticsDate}.txt`);
                        }}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA EXPENSES</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => exportExpensesToCSV(analytics.expenses || [], `gamezone_expenses_${analyticsDate}.csv`)}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => exportExpensesToTXT(analytics.expenses || [], `Daily Cafeteria Expenses (${analyticsDate})`, `gamezone_expenses_${analyticsDate}.txt`)}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* All-Time Report Section */}
              <div className="bg-dark-900/50 p-6 rounded-2xl border border-dark-700">
                <h3 className="text-lg font-bold text-accent-blue mb-4 flex items-center">
                  <Activity size={18} className="mr-2 text-accent-blue" /> All-Time Reports
                </h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-xs text-gray-500 font-semibold block mb-2">SESSIONS & GAMEPLAY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportAllTime('sessions', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportAllTime('sessions', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA SALES SUMMARY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportAllTime('cafeteria', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportAllTime('cafeteria', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Last Week Report Section */}
              <div className="bg-dark-900/50 p-6 rounded-2xl border border-dark-700">
                <h3 className="text-lg font-bold text-yellow-500 mb-4 flex items-center">
                  <Calendar size={18} className="mr-2 text-yellow-500" /> Last Week (7 Days)
                </h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-xs text-gray-500 font-semibold block mb-2">SESSIONS & GAMEPLAY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('week', 'sessions', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('week', 'sessions', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA SALES SUMMARY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('week', 'cafeteria', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('week', 'cafeteria', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA EXPENSES</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('week', 'expenses', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('week', 'expenses', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Last Month Report Section */}
              <div className="bg-dark-900/50 p-6 rounded-2xl border border-dark-700">
                <h3 className="text-lg font-bold text-purple-400 mb-4 flex items-center">
                  <Calendar size={18} className="mr-2 text-purple-400" /> Last Month (30 Days)
                </h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-xs text-gray-500 font-semibold block mb-2">SESSIONS & GAMEPLAY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('month', 'sessions', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('month', 'sessions', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA SALES SUMMARY</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('month', 'cafeteria', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('month', 'cafeteria', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-dark-700/50">
                    <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA EXPENSES</span>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleExportRange('month', 'expenses', 'csv')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                        <span>Excel (CSV)</span>
                      </button>
                      <button
                        onClick={() => handleExportRange('month', 'expenses', 'txt')}
                        className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                      >
                        <FileText size={14} className="text-blue-400 mr-1" />
                        <span>Text File</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Custom Date Range Section */}
              <div className="bg-dark-900/50 p-6 rounded-2xl border border-dark-700 md:col-span-2">
                <h3 className="text-lg font-bold text-blue-400 mb-4 flex items-center">
                  <CalendarRange size={18} className="mr-2 text-blue-400" /> Custom Date Range
                </h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  <div>
                    <label className="block text-xs font-semibold text-gray-400 mb-1.5">START DATE</label>
                    <input 
                      type="date"
                      value={customStartDate}
                      onChange={e => setCustomStartDate(e.target.value)}
                      className="w-full bg-dark-800 border border-dark-700 text-white p-3 rounded-xl outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-400 mb-1.5">END DATE</label>
                    <input 
                      type="date"
                      value={customEndDate}
                      onChange={e => setCustomEndDate(e.target.value)}
                      className="w-full bg-dark-800 border border-dark-700 text-white p-3 rounded-xl outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <span className="text-xs text-gray-500 font-semibold block mb-2">SESSIONS & GAMEPLAY</span>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleExportRange('custom', 'sessions', 'csv')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                          <span>CSV</span>
                        </button>
                        <button
                          onClick={() => handleExportRange('custom', 'sessions', 'txt')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileText size={14} className="text-blue-400 mr-1" />
                          <span>TXT</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA SALES SUMMARY</span>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleExportRange('custom', 'cafeteria', 'csv')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                          <span>CSV</span>
                        </button>
                        <button
                          onClick={() => handleExportRange('custom', 'cafeteria', 'txt')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileText size={14} className="text-blue-400 mr-1" />
                          <span>TXT</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <span className="text-xs text-gray-500 font-semibold block mb-2">CAFETERIA EXPENSES</span>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleExportRange('custom', 'expenses', 'csv')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileSpreadsheet size={14} className="text-green-500 mr-1" />
                          <span>CSV</span>
                        </button>
                        <button
                          onClick={() => handleExportRange('custom', 'expenses', 'txt')}
                          className="flex-1 bg-dark-700 active:bg-dark-600 border border-dark-600 py-2.5 px-3 rounded-xl font-bold text-xs text-gray-300 transition-colors flex items-center justify-center space-x-1"
                        >
                          <FileText size={14} className="text-blue-400 mr-1" />
                          <span>TXT</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setShowExportModal(false)}
                className="px-6 py-2.5 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors text-sm"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Add Expense Modal */}
      {showExpenseModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-dark-800 border border-dark-700 rounded-2xl p-8 max-w-md w-full shadow-2xl transform transition-all animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h2 className="text-2xl font-bold mb-2 flex items-center">
              <DollarSign size={24} className="mr-2 text-red-400" />
              Add Cafeteria Expense
            </h2>
            <p className="text-gray-400 mb-6">Record money used to purchase cafeteria supplies</p>

            <div className="space-y-4 mb-8">
              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1">Item Description / Reason</label>
                <input
                  type="text"
                  placeholder="e.g. Bought 2L Milk, restocked Lays"
                  value={expenseDescription}
                  onChange={e => setExpenseDescription(e.target.value)}
                  className="w-full bg-dark-900 border border-dark-700 rounded-xl p-3 text-white focus:border-accent-green outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-400 mb-1">Amount Spent (₹)</label>
                <input
                  type="number"
                  placeholder="e.g. 150"
                  value={expenseAmount}
                  onChange={e => setExpenseAmount(e.target.value)}
                  className="w-full bg-dark-900 border border-dark-700 rounded-xl p-3 text-white focus:border-accent-green outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-400 mb-2">Funded From (Source)</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => setExpensePaymentMethod('cash')}
                    className={`py-3 rounded-xl font-bold border transition-all text-sm flex items-center justify-center ${expensePaymentMethod === 'cash'
                      ? 'border-accent-green bg-accent-green/10 text-accent-green'
                      : 'border-dark-700 bg-dark-900/50 active:border-gray-500'
                      }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-green-400 mr-2"></span>
                    Cash Register
                  </button>
                  <button
                    onClick={() => setExpensePaymentMethod('gpay')}
                    className={`py-3 rounded-xl font-bold border transition-all text-sm flex items-center justify-center ${expensePaymentMethod === 'gpay'
                      ? 'border-accent-green bg-accent-green/10 text-accent-green'
                      : 'border-dark-700 bg-dark-900/50 active:border-gray-500'
                      }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-400 mr-2"></span>
                    GPay Wallet
                  </button>
                </div>
              </div>
            </div>

            <div className="flex space-x-4">
              <button
                onClick={() => {
                  setShowExpenseModal(false);
                  setExpenseDescription('');
                  setExpenseAmount('');
                  setExpensePaymentMethod('cash');
                  if (returnToExpenseHistory) setActiveScreen('expenses');
                  setReturnToExpenseHistory(false);
                }}
                className="flex-1 py-3 rounded-xl font-bold border border-dark-700 text-gray-300 active:bg-dark-700 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAddExpense}
                disabled={!expenseDescription || !expenseAmount || Number(expenseAmount) <= 0}
                className="flex-1 py-3 rounded-xl font-bold bg-accent-green active:bg-emerald-400 text-dark-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Log Expense
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Dashboard;
