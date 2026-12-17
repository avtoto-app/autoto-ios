/* AutoTO 2.0 — Database layer
 * Новая база данных и безопасная миграция старых данных.
 * Старые localStorage и IndexedDB не удаляются и не перезаписываются.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'autoto-data-v2';
  const DB_VERSION = 2;
  const LEGACY_STORAGE_KEY = 'autoto-v1';
  const LEGACY_DB_NAME = 'autoto';
  const LEGACY_STORE_NAME = 's';
  const STORE_NAMES = [
    'cars', 'maintenanceItems', 'maintenanceRecords', 'expenses',
    'odometerRecords', 'reminders', 'attachments', 'settings', 'meta'
  ];

  let dbPromise = null;

  function makeId(prefix, oldId) {
    if (oldId !== undefined && oldId !== null && oldId !== '') {
      return prefix + '_' + String(oldId);
    }
    if (global.crypto && global.crypto.randomUUID) {
      return prefix + '_' + global.crypto.randomUUID();
    }
    return prefix + '_' + Date.now().toString(36) + '_' +
      Math.random().toString(36).slice(2, 9);
  }

  function validNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function safeObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value : {};
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(
        request.error || new Error('Ошибка IndexedDB')
      );
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(
        transaction.error || new Error('Ошибка транзакции')
      );
      transaction.onabort = () => reject(
        transaction.error || new Error('Транзакция отменена')
      );
    });
  }

 
function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!global.indexedDB) {
      reject(new Error('IndexedDB не поддерживается'));
      return;
    }

    let request;

    try {
      request = global.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;

      function ensureStore(name, keyPath, indexes) {
        let store;

        if (!db.objectStoreNames.contains(name)) {
          store = db.createObjectStore(name, { keyPath });
        } else {
          store = tx.objectStore(name);
        }

        (indexes || []).forEach(index => {
          const [indexName, indexPath] = index;

          if (store.indexNames.contains(indexName)) {
            const existing = store.index(indexName);

            if (existing.keyPath === indexPath) return;

            store.deleteIndex(indexName);
          }

          store.createIndex(indexName, indexPath, {
            unique: false
          });
        });
      }

      ensureStore('cars', 'id', []);

      ensureStore('maintenanceItems', 'id', [
        ['byCarId', 'carId']
      ]);

      ensureStore('maintenanceRecords', 'id', [
        ['byCarId', 'carId'],
        ['byItemId', 'itemId']
      ]);

      ensureStore('expenses', 'id', [
        ['byCarId', 'carId'],
        ['byRecordId', 'maintenanceRecordId']
      ]);

      ensureStore('odometerRecords', 'id', [
        ['byCarId', 'carId']
      ]);

      ensureStore('reminders', 'id', [
        ['byCarId', 'carId']
      ]);

      ensureStore('attachments', 'id', [
        ['byCarId', 'carId']
      ]);

      ensureStore('settings', 'key', []);
      ensureStore('meta', 'key', []);
    };

    request.onsuccess = () => {
      const db = request.result;

      db.onversionchange = () => db.close();

      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;

      reject(
        request.error ||
        new Error('Не удалось открыть базу AutoTO')
      );
    };

    request.onblocked = () => {
      console.warn(
        'Открытие базы ожидает закрытия другой вкладки'
      );
    };
  });

  dbPromise.catch(() => {
    dbPromise = null;
  });

  return dbPromise;
}

  function readLegacyLocalStorage() {
    try {
      const raw = global.localStorage
        ? global.localStorage.getItem(LEGACY_STORAGE_KEY) : null;
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      console.warn('Не удалось прочитать старые локальные данные:', error);
      return null;
    }
  }

  // Читаем обе старые записи: data — гараж, ev — очередь push-уведомлений.
  // База autoto открывается без указания версии, чтобы не менять её структуру.
  function readLegacyIndexedDB() {
    return new Promise((resolve) => {
      if (!global.indexedDB) return resolve(null);
      let request;
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      try {
        request = global.indexedDB.open(LEGACY_DB_NAME);
      } catch (_) {
        finish(null);
        return;
      }
      request.onupgradeneeded = event => {
        // Если старой базы не существовало, отменяем создание пустой базы.
        if (event.oldVersion === 0) {
          try { request.transaction.abort(); } catch (_) {}
        }
      };
      request.onsuccess = async () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(LEGACY_STORE_NAME)) {
          database.close();
          finish(null);
          return;
        }
        try {
          const tx = database.transaction(LEGACY_STORE_NAME, 'readonly');
          const done = transactionDone(tx);
          const store = tx.objectStore(LEGACY_STORE_NAME);
          const dataRequest = store.get('data');
          const eventsRequest = store.get('ev');
          const values = await Promise.all([
            requestResult(dataRequest), requestResult(eventsRequest)
          ]);
          await done;
          database.close();
          let data = values[0] || null;
          if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch (_) { data = null; }
          }
          finish({ data: data, events: safeArray(values[1]) });
        } catch (error) {
          database.close();
          console.warn('Ошибка чтения старой IndexedDB:', error);
          finish(null);
        }
      };
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    });
  }

  function isLegacyGarage(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value.cars) && value.cars.length > 0) return true;
    return Array.isArray(value.items) && (
      value.km !== undefined || value.brand !== undefined || value.car !== undefined
    );
  }

  async function readLegacy() {
    const localData = readLegacyLocalStorage();
    const indexed = await readLegacyIndexedDB();
    if (isLegacyGarage(localData)) {
      return {
        data: localData,
        events: indexed ? safeArray(indexed.events) : [],
        source: 'localStorage'
      };
    }
    if (indexed && isLegacyGarage(indexed.data)) {
      return {
        data: indexed.data,
        events: safeArray(indexed.events),
        source: 'legacy-indexeddb'
      };
    }
    return null;
  }  function legacyToV2(source, legacyEvents) {
    if (!isLegacyGarage(source)) {
      throw new Error('Старые данные AutoTO не найдены');
    }
    const oldCars = Array.isArray(source.cars) ? source.cars : [source];
    const result = {
      cars: [], maintenanceItems: [], maintenanceRecords: [], expenses: [],
      odometerRecords: [], reminders: [], attachments: [], settings: [], meta: []
    };
    const carIdMap = new Map();

    oldCars.forEach((oldCar, carIndex) => {
      const car = safeObject(oldCar);
      const oldCarId = car.id !== undefined ? car.id : carIndex + 1;
      const newCarId = makeId('car', oldCarId);
      const itemIdMap = new Map();
      carIdMap.set(String(oldCarId), newCarId);

      const mileage = validNumber(car.km);
      const lastManualMileage = validNumber(car.kmManual);
      const now = new Date().toISOString();

      result.cars.push({
        id: newCarId,
        name: car.car || [car.brand, car.model].filter(Boolean).join(' ') || 'Автомобиль',
        brand: car.brand || '',
        model: car.model || '',
        year: car.year || '',
        engine: car.eng || '',
        mileage: mileage,
        mileageManual: lastManualMileage !== null,
        lastManualMileage: lastManualMileage,
        coefficient: validNumber(car.coef),
        gpsSince: car.gpsSince ?? null,
        legacyFields: {
          oldId: oldCarId,
          attributes: safeObject(car.attrs),
          attributesKey: car.akey ?? null,
          next: car.next ?? null,
          kmManualRaw: car.kmManual ?? null
        },
        createdAt: now,
        updatedAt: now
      });

      // Переносим всю историю пробега car.h.
      const oldMileageHistory = safeArray(car.h);
      oldMileageHistory.forEach((oldEntry, historyIndex) => {
        const entry = safeObject(oldEntry);
        const value = validNumber(entry.k);
        if (value === null) return;
        result.odometerRecords.push({
          id: makeId('odo', String(oldCarId) + '_history_' + historyIndex),
          carId: newCarId,
          mileage: value,
          date: entry.d || null,
          source: 'legacy_history',
          note: 'История пробега из предыдущей версии AutoTO'
        });
      });

      // Если текущий пробег не совпадает с последней записью истории,
      // добавляем его отдельно.
      const lastHistory = oldMileageHistory.length
        ? safeObject(oldMileageHistory[oldMileageHistory.length - 1]) : null;
      if (mileage !== null && (!lastHistory || validNumber(lastHistory.k) !== mileage)) {
        result.odometerRecords.push({
          id: makeId('odo', oldCarId),
          carId: newCarId,
          mileage: mileage,
          date: now,
          source: 'legacy_current',
          note: 'Пробег на момент переноса данных'
        });
      }

      safeArray(car.items).forEach((oldItem, itemIndex) => {
        const item = safeObject(oldItem);
        const oldItemId = item.id !== undefined ? item.id : itemIndex + 1;
        const newItemId = makeId('item', String(oldCarId) + '_' + String(oldItemId));
        itemIdMap.set(String(oldItemId), newItemId);

        result.maintenanceItems.push({
          id: newItemId,
          carId: newCarId,
          name: item.name || 'Обслуживание',
          intervalMileage: validNumber(item.km),
          intervalMonths: validNumber(item.mo),
          lastMileage: validNumber(item.lastKm),
          lastDate: item.lastDate || null,
          reason: item.why || '',
          generation: item.gen || '',
          automatic: Boolean(item.auto),
          legacyId: oldItemId
        });
      });

      safeArray(car.log).forEach((oldLog, logIndex) => {
        const entry = safeObject(oldLog);
        const oldItemId = entry.iid;
        const itemId = oldItemId !== undefined && oldItemId !== null
          ? itemIdMap.get(String(oldItemId)) || null : null;
        const recordId = makeId('service', String(oldCarId) + '_log_' + logIndex);

        result.maintenanceRecords.push({
          id: recordId,
          carId: newCarId,
          itemId: itemId,
          date: entry.date || null,
          mileage: validNumber(entry.km),
          description: entry.name || 'Обслуживание',
          details: entry.what || '',
          source: 'legacy_log'
        });

        const cost = validNumber(entry.cost);
        if (cost !== null && cost > 0) {
          result.expenses.push({
            id: makeId('expense', String(oldCarId) + '_log_' + logIndex),
            carId: newCarId,
            maintenanceRecordId: recordId,
            date: entry.date || null,
            amount: cost,
            category: 'maintenance',
            description: entry.name || 'Расходы на обслуживание',
            details: entry.what || '',
            source: 'legacy_log'
          });
        }
      });
    });

    const selectedOldCarId = source.cur;
    const selectedCarId = selectedOldCarId !== undefined && selectedOldCarId !== null
      ? carIdMap.get(String(selectedOldCarId)) || null
      : (result.cars[0] ? result.cars[0].id : null);

    const automaticCarId = source.autoCar !== undefined && source.autoCar !== null
      ? carIdMap.get(String(source.autoCar)) || null : null;

    result.settings.push(
      { key: 'selectedCarId', value: selectedCarId },
      { key: 'automaticMileageEnabled', value: Boolean(source.autoOn) },
      { key: 'automaticMileageCarId', value: automaticCarId },
      { key: 'legacyNextCarId', value: source.nid ?? null },
      { key: 'reminderIntervalDays', value: validNumber(source.rem) },
      { key: 'legacyReminderInterval', value: source.rem ?? null },
      { key: 'pushNotificationsEnabled', value: Boolean(source.push) },
      { key: 'legacyPushFlag', value: source.push ?? null },
      { key: 'legacyCloudCode', value: typeof source.cloud === 'string' ? source.cloud : null },
      { key: 'legacyCloudSettings', value: source.cloud ?? null },
      { key: 'legacyPushEvents', value: safeArray(legacyEvents) }
    );

    
result.meta.push(
  {
    key: 'legacyMigration',
    value: {
      completedAt: new Date().toISOString(),
      source: LEGACY_STORAGE_KEY,
      version: 2,
      legacyCars: oldCars.length,
      legacyMileageHistory: oldCars.reduce(
        (sum, car) => sum + safeArray(safeObject(car).h).length,
        0
      ),
      legacyServiceRecords: oldCars.reduce(
        (sum, car) => sum + safeArray(safeObject(car).log).length,
        0
      ),
      legacyPushEvents: safeArray(legacyEvents).length
    }
  },
  {
    key: 'legacySnapshot',
    value: {
      savedAt: new Date().toISOString(),
      source: LEGACY_STORAGE_KEY,
      garage: source,
      pushEvents: safeArray(legacyEvents)
    }
  }
);


    return result;
  }

  function validateConverted(data) {
    if (!data || !Array.isArray(data.cars) || data.cars.length === 0) {
      throw new Error('Проверка не пройдена: автомобили не найдены');
    }

    STORE_NAMES.forEach(name => {
      if (!Array.isArray(data[name])) {
        throw new Error('Проверка не пройдена: ' + name);
      }
    });

    const carIds = new Set(data.cars.map(car => car.id));
    if (carIds.size !== data.cars.length) {
      throw new Error('Проверка не пройдена: повторяющиеся ID автомобилей');
    }

    const itemIds = new Set(data.maintenanceItems.map(item => item.id));

    data.maintenanceItems.forEach(item => {
      if (!carIds.has(item.carId)) {
        throw new Error('У позиции обслуживания отсутствует автомобиль');
      }
    });

    data.maintenanceRecords.forEach(record => {
      if (!carIds.has(record.carId)) {
        throw new Error('У истории обслуживания отсутствует автомобиль');
      }
      if (record.itemId && !itemIds.has(record.itemId)) {
        throw new Error('У записи обслуживания отсутствует позиция');
      }
    });

    data.expenses.forEach(expense => {
      if (!carIds.has(expense.carId)) {
        throw new Error('У расхода отсутствует автомобиль');
      }
      if (expense.maintenanceRecordId &&
          !data.maintenanceRecords.some(
            record => record.id === expense.maintenanceRecordId
          )) {
        throw new Error('У расхода отсутствует связанная запись обслуживания');
      }
    });

   
    data.odometerRecords.forEach(record => {
      if (!carIds.has(record.carId)) {
        throw new Error('У записи пробега отсутствует автомобиль');
      }
      if (validNumber(record.mileage) === null) {
        throw new Error('Обнаружена некорректная запись пробега');
      }
    });

    const migrationMarker = data.meta.find(
      item => item.key === 'legacyMigration'
    );

    const snapshot = data.meta.find(
      item => item.key === 'legacySnapshot'
    );

    if (!migrationMarker || !migrationMarker.value) {
      throw new Error('Не найдена отметка о миграции');
    }

    if (!snapshot || !snapshot.value || !snapshot.value.garage) {
      throw new Error('Не найден полный снимок старых данных');
    }

    return true;
  }
  async function getAll(storeName) {
    if (!STORE_NAMES.includes(storeName)) {
      throw new Error('Неизвестное хранилище: ' + storeName);
    }
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const result = await requestResult(tx.objectStore(storeName).getAll());
    await done;
    return result;
  }

  async function get(storeName, key) {
    if (!STORE_NAMES.includes(storeName)) {
      throw new Error('Неизвестное хранилище: ' + storeName);
    }
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const result = await requestResult(tx.objectStore(storeName).get(key));
    await done;
    return result;
  }

  async function put(storeName, value) {
    if (!STORE_NAMES.includes(storeName)) {
      throw new Error('Неизвестное хранилище: ' + storeName);
    }
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(storeName).put(value);
    await done;
    return value;
  }

  async function remove(storeName, key) {
    if (!STORE_NAMES.includes(storeName)) {
      throw new Error('Неизвестное хранилище: ' + storeName);
    }
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(storeName).delete(key);
    await done;
  }

  async function getSettings() {
    const entries = await getAll('settings');
    const settings = {};
    entries.forEach(entry => {
      settings[entry.key] = entry.value;
    });
    return settings;
  }

  async function setSettings(values) {
    const settings = safeObject(values);
    const db = await openDatabase();
    const tx = db.transaction('settings', 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore('settings');

    Object.keys(settings).forEach(key => {
      store.put({ key: key, value: settings[key] });
    });

    await done;
    return getSettings();
  }

  async function getMigrationStatus() {
    const marker = await get('meta', 'legacyMigration');
    return {
      completed: Boolean(marker && marker.value),
      details: marker ? marker.value : null
    };
  }

  

async function migrateLegacy() {
  const status = await getMigrationStatus();

  if (status.completed) {
    return {
      migrated: false,
      reason: 'already_migrated',
      details: status.details
    };
  }

  const legacy = await readLegacy();

  if (!legacy) {
    return {
      migrated: false,
      reason: 'legacy_data_not_found'
    };
  }

  const converted = legacyToV2(legacy.data, legacy.events);
  validateConverted(converted);

  const db = await openDatabase();
  const tx = db.transaction(STORE_NAMES, 'readwrite');
  const done = transactionDone(tx);

  let alreadyMigrated = false;

  try {
    const metaStore = tx.objectStore('meta');
    const markerRequest = metaStore.get('legacyMigration');

    markerRequest.onsuccess = () => {
      if (markerRequest.result && markerRequest.result.value) {
        alreadyMigrated = true;
        return;
      }

      STORE_NAMES.forEach(storeName => {
        const store = tx.objectStore(storeName);

        converted[storeName].forEach(record => {
          store.put(record);
        });
      });
    };

    markerRequest.onerror = () => {
      try {
        tx.abort();
      } catch (_) {}
    };

    await done;
  } catch (error) {
    try {
      tx.abort();
    } catch (_) {}

    throw error;
  }

  if (alreadyMigrated) {
    return {
      migrated: false,
      reason: 'already_migrated'
    };
  }

  return {
    migrated: true,
    source: legacy.source,
    counts: Object.fromEntries(
      STORE_NAMES.map(name => [name, converted[name].length])
    ),
    preserved: converted.meta[0].value
  };
}


  global.AutoTODB = {
    open: openDatabase,
    migrateLegacy: migrateLegacy,
    getMigrationStatus: getMigrationStatus,
    getAll: getAll,
    get: get,
    put: put,
    remove: remove,
    getSettings: getSettings,
    setSettings: setSettings,
    validateConverted: validateConverted,
    _legacyToV2: legacyToV2
  };

})(typeof window !== 'undefined' ? window : globalThis);
