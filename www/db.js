
/* AutoTO 2.0 — Database layer
 * Новая база данных и безопасная миграция старых данных.
 * Исходные данные не удаляются и не перезаписываются.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'autoto-data-v2';
  const DB_VERSION = 1;
  const LEGACY_STORAGE_KEY = 'autoto-v1';
  const LEGACY_DB_NAME = 'autoto';
  const LEGACY_STORE_NAME = 's';

  const STORE_NAMES = [
    'cars',
    'maintenanceItems',
    'maintenanceRecords',
    'expenses',
    'odometerRecords',
    'reminders',
    'attachments',
    'settings',
    'meta'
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
    if (value === null || value === undefined || value === '') {
      return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function safeObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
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

      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains('cars')) {
          db.createObjectStore('cars', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('maintenanceItems')) {
          const store = db.createObjectStore(
            'maintenanceItems',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
        }

        if (!db.objectStoreNames.contains('maintenanceRecords')) {
          const store = db.createObjectStore(
            'maintenanceRecords',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
          store.createIndex('byItemId', 'itemId', { unique: false });
        }

        if (!db.objectStoreNames.contains('expenses')) {
          const store = db.createObjectStore(
            'expenses',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
          store.createIndex(
            'byRecordId',
            'maintenanceRecordId',
            { unique: false }
          );
        }

        if (!db.objectStoreNames.contains('odometerRecords')) {
          const store = db.createObjectStore(
            'odometerRecords',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
        }

        if (!db.objectStoreNames.contains('reminders')) {
          const store = db.createObjectStore(
            'reminders',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
        }

        if (!db.objectStoreNames.contains('attachments')) {
          const store = db.createObjectStore(
            'attachments',
            { keyPath: 'id' }
          );
          store.createIndex('byCarId', 'carId', { unique: false });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('Не удалось открыть базу AutoTO'));
      };

      request.onblocked = () => {
        console.warn('Открытие базы ожидает закрытия другой вкладки');
      };
    });

    return dbPromise;
  }

  function readLegacyLocalStorage() {
    try {
      const raw = global.localStorage
        ? global.localStorage.getItem(LEGACY_STORAGE_KEY)
        : null;

      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      console.warn('Не удалось прочитать старые локальные данные:', error);
      return null;
    }
  }

  function readLegacyIndexedDB() {
    return new Promise((resolve) => {
      if (!global.indexedDB) {
        resolve(null);
        return;
      }

      let request;

      try {
        request = global.indexedDB.open(LEGACY_DB_NAME);
      } catch (_) {
        resolve(null);
        return;
      }

      request.onupgradeneeded = (event) => {
        if (event.oldVersion === 0) {
          request.transaction.abort();
        }
      };

      request.onsuccess = async () => {
        const database = request.result;

        if (!database.objectStoreNames.contains(LEGACY_STORE_NAME)) {
          database.close();
          resolve(null);
          return;
        }

        try {
          const transaction = database.transaction(
            LEGACY_STORE_NAME,
            'readonly'
          );
          const done = transactionDone(transaction);
          const dataRequest = transaction
            .objectStore(LEGACY_STORE_NAME)
            .get('data');

          const result = await requestResult(dataRequest);
          await done;
          database.close();

          if (typeof result === 'string') {
            try {
              resolve(JSON.parse(result));
            } catch (_) {
              resolve(null);
            }
          } else {
            resolve(result || null);
          }
        } catch (error) {
          database.close();
          console.warn('Ошибка чтения старой IndexedDB:', error);
          resolve(null);
        }
      };

      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }

  function isLegacyGarage(value) {
    if (!value || typeof value !== 'object') return false;

    if (Array.isArray(value.cars) && value.cars.length > 0) {
      return true;
    }

    return (
      Array.isArray(value.items) &&
      (
        value.km !== undefined ||
        value.brand !== undefined ||
        value.car !== undefined
      )
    );
  }

  async function readLegacy() {
    const localData = readLegacyLocalStorage();

    if (isLegacyGarage(localData)) {
      return {
        data: localData,
        source: 'localStorage'
      };
    }

    const indexedData = await readLegacyIndexedDB();

    if (isLegacyGarage(indexedData)) {
      return {
        data: indexedData,
        source: 'legacy-indexeddb'
      };
    }

    return null;
  }

  function legacyToV2(source) {
    if (!isLegacyGarage(source)) {
      throw new Error('Старые данные AutoTO не найдены');
    }

    const oldCars = Array.isArray(source.cars)
      ? source.cars
      : [source];

    const result = {
      cars: [],
      maintenanceItems: [],
      maintenanceRecords: [],
      expenses: [],
      odometerRecords: [],
      reminders: [],
      attachments: [],
      settings: [],
      meta: []
    };

    const carIdMap = new Map();

    oldCars.forEach((oldCar, carIndex) => {
      const car = safeObject(oldCar);
      const oldCarId = car.id !== undefined ? car.id : carIndex + 1;
      const newCarId = makeId('car', oldCarId);
      const itemIdMap = new Map();

      carIdMap.set(String(oldCarId), newCarId);

      const mileage = validNumber(car.km);

      result.cars.push({
        id: newCarId,
        name: car.car ||
          [car.brand, car.model].filter(Boolean).join(' ') ||
          'Автомобиль',
        brand: car.brand || '',
        model: car.model || '',
        year: car.year || '',
        engine: car.eng || '',
        mileage: mileage,
        mileageManual: car.kmManual === true,
        coefficient: validNumber(car.coef),
        gpsSince: car.gpsSince || null,
        next: safeObject(car.next),
        legacyFields: {
          oldId: oldCarId,
          attributes: safeObject(car.attrs),
          attributesKey: car.akey || null
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      if (mileage !== null) {
        result.odometerRecords.push({
          id: makeId('odo', oldCarId),
          carId: newCarId,
          mileage: mileage,
          date: new Date().toISOString(),
          source: 'legacy_migration',
          note: 'Пробег на момент переноса данных'
        });
      }

      safeArray(car.items).forEach((oldItem, itemIndex) => {
        const item = safeObject(oldItem);
        const oldItemId = item.id !== undefined
          ? item.id
          : itemIndex + 1;
        const newItemId = makeId(
          'item',
          String(oldCarId) + '_' + String(oldItemId)
        );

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
          automatic: item.auto !== false,
          legacyId: oldItemId
        });

        safeArray(item.h).forEach((history, historyIndex) => {
          const entry = safeObject(history);

          result.maintenanceRecords.push({
            id: makeId(
              'service',
              String(oldCarId) + '_' + String(oldItemId) +
              '_' + String(historyIndex)
            ),
            carId: newCarId,
            itemId: newItemId,
            date: entry.d || null,
            mileage: validNumber(entry.k),
            description: item.name || 'Обслуживание',
            source: 'legacy_history'
          });
        });
      });

      safeArray(car.log).forEach((oldLog, logIndex) => {
        const entry = safeObject(oldLog);
        const oldItemId = entry.iid;
        const itemId = oldItemId !== undefined && oldItemId !== null
          ? itemIdMap.get(String(oldItemId)) || null
          : null;

        const recordId = makeId(
          'service',
          String(oldCarId) + '_log_' + String(logIndex)
        );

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
            id: makeId(
              'expense',
              String(oldCarId) + '_log_' + String(logIndex)
            ),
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
    const selectedCarId = selectedOldCarId !== undefined &&
      selectedOldCarId !== null
      ? carIdMap.get(String(selectedOldCarId)) || null
      : result.cars[0]?.id || null;

    const automaticCarId = source.autoCar !== undefined &&
      source.autoCar !== null
      ? carIdMap.get(String(source.autoCar)) || null
      : null;

    result.settings.push(
      { key: 'selectedCarId', value: selectedCarId },
      { key: 'automaticMileageEnabled', value: source.autoOn === true },
      { key: 'automaticMileageCarId', value: automaticCarId },
      { key: 'legacyNextCarId', value: source.nid ?? null },
      { key: 'legacyReminders', value: safeArray(source.rem) },
      { key: 'legacyPushSettings', value: safeObject(source.push) },
      { key: 'legacyCloudSettings', value: safeObject(source.cloud) }
    );

    result.meta.push({
      key: 'legacyMigration',
      value: {
        completedAt: new Date().toISOString(),
        source: LEGACY_STORAGE_KEY,
        version: 1
      }
    });

    return result;
  }

  function validateConverted(data) {
    if (!data || !Array.isArray(data.cars) || data.cars.length === 0) {
      throw new Error('Проверка не пройдена: автомобили не найдены');
    }

    const carIds = new Set(data.cars.map(car => car.id));

    STORE_NAMES.forEach(name => {
      if (!Array.isArray(data[name])) {
        throw new Error('Проверка не пройдена: ' + name);
      }
    });

    data.maintenanceItems.forEach(item => {
      if (!carIds.has(item.carId)) {
        throw new Error('У записи обслуживания отсутствует автомобиль');
      }
    });

    data.maintenanceRecords.forEach(record => {
      if (!carIds.has(record.carId)) {
        throw new Error('У истории обслуживания отсутствует автомобиль');
      }
    });

    data.expenses.forEach(expense => {
      if (!carIds.has(expense.carId)) {
        throw new Error('У расхода отсутствует автомобиль');
      }
    });

    return true;
  }

  async function getAll(storeName) {
    if (!STORE_NAMES.includes(storeName)) {
      throw new Error('Неизвестное хранилище: ' + storeName);
    }

    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const result = await requestResult(
      tx.objectStore(storeName).getAll()
    );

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
    const result = await requestResult(
      tx.objectStore(storeName).get(key)
    );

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

    const converted = legacyToV2(legacy.data);
    validateConverted(converted);

    const db = await openDatabase();
    const tx = db.transaction(STORE_NAMES, 'readwrite');
    const done = transactionDone(tx);

    try {
      STORE_NAMES.forEach(storeName => {
        const store = tx.objectStore(storeName);

        converted[storeName].forEach(record => {
          store.put(record);
        });
      });

      await done;
    } catch (error) {
      try {
        tx.abort();
      } catch (_) {
        // Транзакция могла уже завершиться.
      }

      throw error;
    }

    return {
      migrated: true,
      source: legacy.source,
      counts: Object.fromEntries(
        STORE_NAMES.map(name => [name, converted[name].length])
      )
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
