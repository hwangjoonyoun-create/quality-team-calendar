'use strict';

const calendarBridge = window.qualityCalendar;
const byId = id => document.getElementById(id);
const mainPage = byId('calendar-page');
const connectPanel = byId('connect-panel');
const connectionStatus = byId('connect-status');
const retry = byId('connect-retry');

const refresh = byId('refresh-calendar');

let client;
let revision;
let confirmed;
let saving = false;
let reading = false;
let generation = 0;

function lockCalendar(locked) {
  refresh.disabled = locked || reading;
  mainPage.inert = locked;
  byId('members').inert = locked;
  byId('popup').inert = locked;
}

function showConnection(message, canRetry = false) {
  connectionStatus.textContent = message;
  connectPanel.hidden = false;
  retry.hidden = !canRetry;
}

function showCalendar(row) {
  const firstLoad = mainPage.hidden;
  confirmed = structuredClone(row.data);
  revision = row.revision;
  calendarBridge.replaceSharedState(row.data);
  mainPage.hidden = false;
  connectPanel.hidden = true;
  if (firstLoad && window.matchMedia('(max-width: 690px), (pointer: coarse)').matches) {
    byId('grid').querySelector('[aria-current="date"]')
      ?.scrollIntoView({block:'center',inline:'center'});
  }
}

async function fetchCalendar() {
  const {data,error} = await client.from('quality_calendar').select('data,revision').eq('id',1).single();
  if (error) throw error;
  return data;
}

async function syncCalendar(manual = false) {
  if (!client || saving || reading) return;
  if (calendarBridge.hasOpenEditor()) {
    if (manual) calendarBridge.notice('편집 창을 닫은 뒤 새로고침해 주세요.');
    return;
  }
  const requestGeneration = generation;
  reading = true;
  retry.disabled = true;
  refresh.disabled = true;
  try {
    const row = await fetchCalendar();
    if (generation === requestGeneration && !calendarBridge.hasOpenEditor()) {
      if (row.revision !== revision) showCalendar(row);
      if (manual) calendarBridge.notice('최신 일정을 확인했습니다.');
    }
  } catch {
    if (revision === undefined) showConnection('공동 일정을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',true);
    else if (manual) calendarBridge.notice('새로고침에 실패했습니다. 다시 시도해 주세요.');
  } finally {
    reading = false;
    refresh.disabled = saving;
    retry.disabled = false;
  }
}

window.qualityCalendarShared = {
  async save(next, message) {
    if (saving || revision === undefined) return;
    saving = true;
    const snapshot = structuredClone(next);
    ++generation;
    lockCalendar(true);
    try {
      const {data,error} = await client.rpc('save_quality_calendar', {
        expected_revision:revision,
        next_data:snapshot,
      });
      if (error) throw error;
      if (data === null) {
        showCalendar(await fetchCalendar());
        calendarBridge.notice('다른 사람이 먼저 저장했습니다. 최신 일정에서 변경을 다시 입력해 주세요.');
        return;
      }
      revision = data;
      confirmed = snapshot;
      if (message) calendarBridge.notice(message);
    } catch {
      calendarBridge.replaceSharedState(structuredClone(confirmed));
      calendarBridge.notice('저장에 실패했습니다. 마지막으로 확인된 일정을 표시합니다.');
    } finally {
      saving = false;
      lockCalendar(false);
    }
  },
};

function enablePullToRefresh() {
  let origin;
  const threshold = 70;
  const atTop = () => mainPage.scrollTop <= 0 && window.scrollY <= 0;

  mainPage.addEventListener('touchstart', event => {
    origin = undefined;
    if (event.touches.length !== 1 || !atTop() ||
        event.target.closest('button, input, select, textarea')) return;
    const {clientX,clientY} = event.touches[0];
    origin = {clientX,clientY};
  }, {passive:true});

  mainPage.addEventListener('touchmove', event => {
    if (!origin) return;
    const {clientX,clientY} = event.touches[0];
    const vertical = clientY - origin.clientY;
    const horizontal = Math.abs(clientX - origin.clientX);
    if (event.touches.length !== 1 || vertical < -10 ||
        (horizontal > 12 && horizontal > vertical) || !atTop()) {
      origin = undefined;
      return;
    }
    if (vertical > 10 && vertical > horizontal && event.cancelable) event.preventDefault();
  }, {passive:false});

  mainPage.addEventListener('touchend', event => {
    const start = origin;
    origin = undefined;
    if (!start || !atTop()) return;
    const {clientX,clientY} = event.changedTouches[0];
    const distance = clientY - start.clientY;
    if (distance >= threshold && distance > Math.abs(clientX - start.clientX)) syncCalendar(true);
  }, {passive:true});

  mainPage.addEventListener('touchcancel', () => { origin = undefined; }, {passive:true});
}

function start() {
  const config = window.qualitySupabaseConfig;
  let projectUrl;
  try { projectUrl = new URL(config?.url ?? ''); } catch {}
  if (projectUrl?.protocol !== 'https:' || !config?.publishableKey?.startsWith('sb_publishable_')) {
    showConnection('공동 일정 연결 설정이 필요합니다.');
    return;
  }
  if (!window.supabase?.createClient) {
    showConnection('연결 구성 요소를 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
    return;
  }
  client = window.supabase.createClient(projectUrl.origin,config.publishableKey,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  });
  retry.addEventListener('click',()=>syncCalendar());
  refresh.addEventListener('click',()=>syncCalendar(true));
  enablePullToRefresh();
  syncCalendar();
  setInterval(()=>{ if (!document.hidden) syncCalendar(); },15000);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) syncCalendar(); });
}

start();
