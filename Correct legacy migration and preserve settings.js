/* AutoTO 2.0 — локальная база данных и безопасная миграция.
 * Подключать как обычный script: <script src="db.js"></script>
 * Не меняет и не удаляет старые localStorage/IndexedDB данные.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'autoto-data-v2';
  const DB_VERSION = 1;
  const LEGACY_KEY = 'autoto-v1';
  const STORE_NAMES = [
    'cars', 'maintenanceItems', 'maintenanceRecords',
    'expenses', 'odometerRecords', 'reminders',
    'attachments', 'settings', 'meta'
  ];

  let dbPromise;

  function makeId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Ошибка IndexedDB'));
    });
  }

  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Транзакция IndexedDB отменена'));
    });
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB недоступна в этом браузере'));
        return;
      }
      const request = global.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        STORE_NAMES.forEach(name => {
          if (db.objectStoreNames.contains(name)) return;
          if (name === 'settings' || name === 'meta') {
            db.createObjectStore(name, { keyPath: 'key' });
          } else {
            const store = db.createObjectStore(name, { keyPath: 'id' });
            if (name !== 'cars' && name !== 'attachments') {
              store.createIndex('byCarId', 'carId', { unique: false });
            }
            if (name === 'expenses') {
              store.createIndex('byRecordId', 'maintenanceRecordId', { unique: false });
            }
          }
        });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Не удалось открыть базу AutoTO 2.0'));
      request.onblocked = () => reject(new Error('База занята другой открытой вкладкой. Закройте другие окна AutoTO и повторите.'));
    });
    return dbPromise;
  }

  async function getLegacyFromIndexedDB() {
    if (!global.indexedDB) return null;
    return new Promise(resolve => {
      let request;
      try {
        request = global.indexedDB.open('autoto', 1);
      } catch (_) {
        resolve(null);
        return;
      }
      request.onupgradeneeded = event => {
        // Не создаём пустую старую базу при попытке чтения: если oldVersion=0,
        // значит прежней базы не было. Отменяем upgrade без изменения данных.
        if (event.oldVersion === 0) {
          try { request.transaction.abort(); } catch (_) {}
          resolve(null);
          return;
        }
        // В существующей версии AutoTO хранилище 's' содержит резервную копию 'data'
        // и очередь push-событий 'ev'. Мы читаем только 'data'.
        if (!request.result.objectStoreNames.contains('s')) {
          try { request.transaction.abort(); } catch (_) {}
          resolve(null);
        }
      };
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const oldDb = request.result;
        if (!oldDb.objectStoreNames.contains('s')) {
          oldDb.close();
          resolve(null);
          return;
        }
        let getRequest;
        try {
          getRequest = oldDb.transaction('s', 'readonly').objectStore('s').get('data');
        } catch (_) {
          oldDb.close();
          resolve(null);
          return;
        }
        getRequest.onsuccess = () => {
          oldDb.close();
          try {
            const value = getRequest.result;
            resolve(typeof value === 'string' ? JSON.parse(value) : (value || null));
          } catch (_) {
            resolve(null);
          }
        };
        getRequest.onerror = () => {
          oldDb.close();
          resolve(null);
        };
      };
    });
  }

  async function readLegacy() {
    let localValue = null;
    try {
      const raw = global.localStorage && global.localStorage.getItem(LEGACY_KEY);
      if (raw) localValue = JSON.parse(raw);
    } catch (_) {
      // Если localStorage повреждён/недоступен, пробуем старую резервную копию IndexedDB.
    }
    if (isLegacyGarage(localValue)) return { data: localValue, source: 'localStorage' };

    const indexedValue = await getLegacyFromIndexedDB();
    if (isLegacyGarage(indexedValue)) return { data: indexedValue, source: 'legacy-indexeddb' };
    return null;
  }

  function isLegacyGarage(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value.cars)) return value.cars.length > 0;
    // Поддержка старого формата с одним автомобилем.
    return Array.isArray(value.items) &&
      (Object.prototype.hasOwnProperty.call(value, 'km') ||
       Object.prototype.hasOwnProperty.call(value, 'brand') ||
       Object.prototype.hasOwnProperty.call(value, 'car'));
  }

  function legacyToV2(legacy) {
    let source = legacy;
    if (source && Array.isArray(source.items) && !Array.isArray(source.cars)) {
      source = {
        cars: [Object.assign({}, source, { id: source.id || 1 })],
        cur: source.id || 1,
        rem: source.rem,
        push: source.push,
        cloud: source.cloud
      };
    }
    if (!source || !Array.isArray(source.cars) || source.cars.length === 0) {
      throw new Error('Старая база не содержит автомобилей');
    }

    const result = {
      cars: [], maintenanceItems: [], maintenanceRecords: [],
      expenses: [], odometerRecords: [], reminders: [],
      settings: [], counts: {}
    };
    const carIdMap = new Map();
    const itemIdMap = new Map();
    const now = new Date().toISOString();

    source.cars.forEach((oldCar, carIndex) => {
      const carId = makeId();
      carIdMap.set(String(oldCar.id ?? carIndex), carId);

      result.cars.push({
        id: carId,
        legacyId: oldCar.id ?? carIndex,
        name: oldCar.car || [oldCar.brand, oldCar.model].filter(Boolean).join(' ') || 'Мой автомобиль',
        brand: oldCar.brand || '',
        model: oldCar.model || '',
        year: oldCar.year || null,
        engineVolume: oldCar.eng || null,
        attributes: oldCar.attrs || {},
        currentMileage: oldCar.km == null || oldCar.km === '' ? null : (Number.isFinite(Number(oldCar.km)) ? Number(oldCar.km) : null),
        manualMileage: oldCar.kmManual ?? null,
        mileageCorrection: oldCar.coef ?? 1,
        gpsMileageSinceManual: oldCar.gpsSince ?? 0,
        createdAt: now,
        updatedAt: now,
        legacyFields: {
          nextItemId: oldCar.next ?? null,
          attributesKey: oldCar.akey ?? null
        }
      });

      (Array.isArray(oldCar.items) ? oldCar.items : []).forEach((item, itemIndex) => {
        const itemId = makeId();
        itemIdMap.set(String(oldCar.id ?? carIndex) + ':' + String(item.id ?? itemIndex), itemId);
        result.maintenanceItems.push({
          id: itemId,
          carId,
          legacyId: item.id ?? itemIndex,
          name: item.name || 'Расходник',
          category: item.category || null,
          manufacturer: item.manufacturer || '',
          partNumber: item.partNumber || '',
          intervalKm: Number(item.km) || 0,
          intervalMonths: Number(item.mo) || 0,
          lastReplacementMileage: item.lastKm ?? null,
          lastReplacementDate: item.lastDate || null,
          notes: item.why || '',
          grammaticalName: item.gen || '',
          isRecommended: !!item.auto,
          createdAt: now,
          updatedAt: now
        });
      });

      (Array.isArray(oldCar.h) ? oldCar.h : []).forEach((entry, index) => {
        if (!entry || !entry.d || entry.k == null || entry.k === '' || !Number.isFinite(Number(entry.k))) return;
        result.odometerRecords.push({
          id: makeId(),
          carId,
          mileage: Number(entry.k),
          recordedAt: entry.d,
          source: 'legacy',
          legacyIndex: index,
          createdAt: now
        });
      });

      (Array.isArray(oldCar.log) ? oldCar.log : []).forEach((entry, index) => {
        if (!entry || typeof entry !== 'object') return;
        const recordId = makeId();
        const mappedItemId = itemIdMap.get(String(oldCar.id ?? carIndex) + ':' + String(entry.iid));
        result.maintenanceRecords.push({
          id: recordId,
          carId,
          maintenanceItemId: mappedItemId || null,
          legacyId: entry.id ?? index,
          title: entry.name || 'Обслуживание',
          date: entry.date || null,
          mileage: entry.km == null || entry.km === '' ? null : (Number.isFinite(Number(entry.km)) ? Number(entry.km) : null),
          description: entry.what || '',
          source: 'legacy',
          createdAt: now,
          updatedAt: now
        });

        const amount = Number(entry.cost) || 0;
        if (amount > 0) {
          result.expenses.push({
            id: makeId(),
            carId,
            maintenanceRecordId: recordId,
            category: 'maintenance',
            title: entry.name || 'Обслуживание',
            amount,
            currency: 'RUB',
            date: entry.date || null,
            mileage: entry.km == null || entry.km === '' ? null : (Number.isFinite(Number(entry.km)) ? Number(entry.km) : null),
            description: entry.what || '',
            source: 'legacy',
            createdAt: now
          });
        }
      });
    });

    result.settings.push({ key: 'global', value: {
      selectedCarId: carIdMap.get(String(source.cur)) || result.cars[0].id,
      reminderIntervalDays: Number(source.rem) || 14,
      pushEnabled: !!source.push,
      automaticMileageEnabled: !!source.autoOn,
      automaticMileageCarId: source.autoCar == null ? null : (carIdMap.get(String(source.autoCar)) || null),
      legacyNextCarId: source.nid ?? null,
      legacyCloudBackupEnabled: !!source.cloud,
      legacyCloudBackupCode: source.cloud || null,
      schemaVersion: 2
    }});

    result.counts = {
      cars: result.cars.length,
      maintenanceItems: result.maintenanceItems.length,
      maintenanceRecords: result.maintenanceRecords.length,
      expenses: result.expenses.length,
      odometerRecords: result.odometerRecords.length
    };
    return result;
  }

  function validateConverted(data) {
    if (!data.cars.length) throw new Error('Проверка не пройдена: нет автомобилей');
    const carIds = new Set(data.cars.map(x => x.id));
    const itemIds = new Set(data.maintenanceItems.map(x => x.id));
    for (const item of data.maintenanceItems) {
      if (!carIds.has(item.carId)) throw new Error('Проверка не пройдена: расходник без автомобиля');
    }
    for (const record of data.maintenanceRecords) {
      if (!carIds.has(record.carId)) throw new Error('Проверка не пройдена: обслуживание без автомобиля');
      if (record.maintenanceItemId && !itemIds.has(record.maintenanceItemId)) {
        throw new Error('Проверка не пройдена: неизвестный расходник в истории');
      }
    }
    for (const expense of data.expenses) {
      if (!carIds.has(expense.carId)) throw new Error('Проверка не пройдена: расход без автомобиля');
    }
    for (const point of data.odometerRecords) {
      if (!carIds.has(point.carId)) throw new Error('Проверка не пройдена: пробег без автомобиля');
    }
    return true;
  }

  async function getMigrationStatus() {
    const db = await openDatabase();
    const tx = db.transaction('meta', 'readonly');
    const value = await requestResult(tx.objectStore('meta').get('migration-v1-to-v2'));
    return value || null;
  }

  async function migrateLegacy() {
    const db = await openDatabase();
    const existing = await getMigrationStatus();
    if (existing && existing.status === 'completed') {
      return { status: 'already-completed', report: existing.report };
    }

    const legacy = await readLegacy();
    if (!legacy) return { status: 'no-legacy-data' };

    const converted = legacyToV2(legacy.data);
    validateConverted(converted);

    const report = {
      source: legacy.source,
      migratedAt: new Date().toISOString(),
      counts: converted.counts,
      legacySnapshotPreserved: true
    };

    const tx = db.transaction(STORE_NAMES, 'readwrite');
    const done = transactionDone(tx);

    // Исходный объект сохраняется в новой базе как дополнительный снимок.
    // Исходные localStorage и IndexedDB записи также остаются нетронутыми.
    tx.objectStore('meta').put({
      key: 'legacy-v1-snapshot',
      value: legacy.data,
      savedAt: report.migratedAt
    });

    converted.cars.forEach(x => tx.objectStore('cars').put(x));
    converted.maintenanceItems.forEach(x => tx.objectStore('maintenanceItems').put(x));
    converted.maintenanceRecords.forEach(x => tx.objectStore('maintenanceRecords').put(x));
    converted.expenses.forEach(x => tx.objectStore('expenses').put(x));
    converted.odometerRecords.forEach(x => tx.objectStore('odometerRecords').put(x));
    converted.settings.forEach(x => tx.objectStore('settings').put(x));

    tx.objectStore('meta').put({
      key: 'migration-v1-to-v2',
      status: 'completed',
      report,
      counts: converted.counts
    });

    await done;
    return { status: 'completed', report };
  }

  async function getAll(storeName) {
    if (!STORE_NAMES.includes(storeName)) throw new Error('Неизвестное хранилище: ' + storeName);
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    return requestResult(tx.objectStore(storeName).getAll());
  }

  async function get(storeName, id) {
    if (!STORE_NAMES.includes(storeName)) throw new Error('Неизвестное хранилище: ' + storeName);
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    return requestResult(tx.objectStore(storeName).get(id));
  }

  async function put(storeName, value) {
    if (!STORE_NAMES.includes(storeName)) throw new Error('Неизвестное хранилище: ' + storeName);
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await transactionDone(tx);
    return value;
  }

  async function remove(storeName, id) {
    if (!STORE_NAMES.includes(storeName)) throw new Error('Неизвестное хранилище: ' + storeName);
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    await transactionDone(tx);
  }

  async function getSettings() {
    const entry = await get('settings', 'global');
    return entry ? entry.value : null;
  }

  async function setSettings(value) {
    return put('settings', { key: 'global', value });
  }

  global.AutoTODB = Object.freeze({
    version: 2,
    open: openDatabase,
    migrateLegacy,
    getMigrationStatus,
    getAll,
    get,
    put,
    remove,
    getSettings,
    setSettings,
    validateConverted,
    _legacyToV2: legacyToV2
  });
})(typeof window !== 'undefined' ? window : globalThis);
