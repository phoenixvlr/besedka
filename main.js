import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// === НАСТРОЙКИ ОТПРАВКИ ЗАЯВКИ (FORMSPREE) ===
const FORMSPREE_ENDPOINT = 'https://formspree.io/f/xkjbrbkp';

// === 1. КОНФИГУРАЦИЯ МОДЕЛЕЙ И ЦЕН ===
const BASE_PRICE = 115000; // Каркас беседки (стены и крыша)
const MAX_QTY = 10;
const MOVABLE_CATEGORIES = ['benches', 'tables'];

const CATALOG = {
  // Полы: выбирается только один, не перемещаются и не вращаются
  floors: [
    {
      id: 'none',
      name: 'Без пола (база)',
      desc: 'Открытый грунт / ваше основание',
      price: 0,
      file: null
    },
    {
      id: 'floor_gravel',
      name: 'Пол из щебня',
      desc: 'Дренажная подушка + декоративный щебень',
      price: 12000,
      file: './models/floor_gravel.glb',
      pos: [0, 0, 0]
    },
    {
      id: 'floor_tile',
      name: 'Пол из плитки',
      desc: 'Тротуарная плитка с бордюром',
      price: 24000,
      file: './models/floor_tile.glb',
      pos: [0, 0, 0]
    },
    {
      id: 'floor_stone',
      name: 'Пол из камня',
      desc: 'Натуральный плитняк повышенной прочности',
      price: 32000,
      file: './models/floor_stone.glb',
      pos: [0, 0, 0]
    }
  ],
  // Лавочки: до 10 шт., можно перемещать и вращать по горизонтали
  benches: [
    {
      id: 'bench_double',
      name: 'Лавочка двуместная',
      desc: 'Компактная скамья из строганого бруса',
      price: 8500,
      file: './models/bench_double.glb',
      basePos: [-0.8, 0, 0],
      stepOffset: [0.55, 0, 0.45]
    },
    {
      id: 'bench_triple',
      name: 'Лавочка тройная (длинная)',
      desc: 'Объединённая длинная лавка вдоль стены',
      price: 14000,
      file: './models/bench_triple.glb',
      basePos: [0, 0, -0.7],
      stepOffset: [0, 0, 0.55]
    }
  ],
  // Столы: до 10 шт., можно перемещать и вращать по горизонтали
  tables: [
    {
      id: 'extra_item',
      name: 'Стол деревянный',
      desc: 'Устойчивый стол из строганого бруса',
      price: 11000,
      file: './models/extra_item.glb',
      basePos: [0, 0, 0],
      stepOffset: [0.6, 0, 0.5]
    }
  ]
};

// Количество (0..10) только для перемещаемых категорий (лавочки и столы)
const quantities = {};
MOVABLE_CATEGORIES.forEach(cat => {
  CATALOG[cat].forEach(item => {
    quantities[item.id] = 0;
  });
});

const state = {
  activeTab: 'floors',
  selectedFloor: 'none',
  moveEnabled: false,
  selectedObject: null
};

// === 2. НАСТРОЙКА 3D-СЦЕНЫ ===
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#e8eef2');

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100);
camera.position.set(4.5, 3.2, 5.5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1.2, 0);

// Инструмент перемещения выбранной мебели внутри беседки
const transformControls = new TransformControls(camera, renderer.domElement);
transformControls.showY = false; // Двигаем только по плоскости пола (X и Z)
transformControls.addEventListener('dragging-changed', (event) => {
  controls.enabled = !event.value;
});
scene.add(transformControls);

// Освещение
scene.add(new THREE.AmbientLight(0xffffff, 1.3));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);

// Мягкая подложка-земля
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(7, 32),
  new THREE.MeshStandardMaterial({ color: '#dce4ea', roughness: 0.9 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.01;
scene.add(ground);

// === 3. ЗАГРУЗКА МОДЕЛЕЙ ===
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);

const floorMeshes = {};       // Статичные полы (не перемещаются и не вращаются)
const templates = {};         // Шаблоны для лавочек и столов
const spawnedInstances = {};  // { itemId: [THREE.Object3D, ...] }
const movableRoots = [];      // Только объекты, которые можно двигать и вращать

// Оборачиваем модель в группу с центром по X/Z в основании, чтобы поворот на 90/180/270/360° был ровно вокруг оси объекта
function createCenteredPivotGroup(rawScene) {
  const box = new THREE.Box3().setFromObject(rawScene);
  const center = box.getCenter(new THREE.Vector3());
  rawScene.position.x -= center.x;
  rawScene.position.z -= center.z;

  const pivotGroup = new THREE.Group();
  pivotGroup.add(rawScene);
  return pivotGroup;
}

// Базовая беседка
loader.load('./models/gazebo_base.glb', (gltf) => {
  scene.add(gltf.scene);
  document.getElementById('loader-overlay').style.opacity = '0';
  setTimeout(() => document.getElementById('loader-overlay').remove(), 300);
}, undefined, (err) => {
  console.error('Ошибка загрузки базовой беседки:', err);
  document.getElementById('loader-overlay').textContent = 'Ошибка: не найден файл gazebo_base.glb';
});

// Загрузка полов (статично)
CATALOG.floors.forEach(item => {
  if (!item.file) return;
  loader.load(item.file, (gltf) => {
    const model = gltf.scene;
    model.position.set(...(item.pos || [0, 0, 0]));
    model.visible = (state.selectedFloor === item.id);
    scene.add(model);
    floorMeshes[item.id] = model;
  });
});

// Загрузка шаблонов лавочек и столов
MOVABLE_CATEGORIES.forEach(cat => {
  CATALOG[cat].forEach(item => {
    spawnedInstances[item.id] = [];
    if (!item.file) return;
    loader.load(item.file, (gltf) => {
      templates[item.id] = createCenteredPivotGroup(gltf.scene);
      syncInstancesForItem(item);
    });
  });
});

function updateFloorVisibility() {
  CATALOG.floors.forEach(item => {
    if (item.file && floorMeshes[item.id]) {
      floorMeshes[item.id].visible = (item.id === state.selectedFloor);
    }
  });
}

// Раскладываем экземпляры лавочек/столов (до 10 шт.) гармонично внутри беседки
function syncInstancesForItem(item) {
  const template = templates[item.id];
  if (!template) return;

  const targetQty = quantities[item.id] || 0;
  const currentList = spawnedInstances[item.id];

  while (currentList.length > targetQty) {
    const removed = currentList.pop();
    if (state.selectedObject === removed) {
      clearSelectedMovable();
    }
    const idx = movableRoots.indexOf(removed);
    if (idx !== -1) movableRoots.splice(idx, 1);
    scene.remove(removed);
  }

  while (currentList.length < targetQty) {
    const index = currentList.length;
    const clone = template.clone(true);
    clone.userData.itemName = `${item.name} #${index + 1}`;
    clone.userData.itemId = item.id;
    clone.userData.rotationDeg = 360;

    const col = index % 2;
    const row = Math.floor(index / 2);
    const [bx, by, bz] = item.basePos || [0, 0, 0];
    const [ox, oy, oz] = item.stepOffset || [0.5, 0, 0.5];

    const x = THREE.MathUtils.clamp(bx + (col - 0.5) * ox, -1.2, 1.2);
    const y = by + index * oy;
    const z = THREE.MathUtils.clamp(bz + (row - 1) * oz, -1.2, 1.2);

    clone.position.set(x, y, z);
    scene.add(clone);
    currentList.push(clone);
    movableRoots.push(clone);
  }
}

// === 4. ВЫБОР, ПЕРЕМЕЩЕНИЕ И ПОВОРОТ НА 90 / 180 / 270 / 360° ===
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const rotateGroup = document.getElementById('rotate-group');
const rotButtons = document.querySelectorAll('.rot-btn');

function updateRotateButtonsUI(activeDeg) {
  rotButtons.forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.deg) === activeDeg);
  });
}

function clearSelectedMovable() {
  state.selectedObject = null;
  transformControls.detach();
  rotateGroup.classList.remove('visible');
  document.getElementById('selected-part-label').textContent = 'Нажмите на лавочку или стол';
}

function findMovableRoot(obj) {
  let curr = obj;
  while (curr) {
    if (movableRoots.includes(curr)) return curr;
    curr = curr.parent;
  }
  return null;
}

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (!state.moveEnabled) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(movableRoots, true);
  if (hits.length > 0) {
    const root = findMovableRoot(hits[0].object);
    if (root) {
      state.selectedObject = root;
      transformControls.attach(root);
      rotateGroup.classList.add('visible');
      updateRotateButtonsUI(root.userData.rotationDeg || 360);
      document.getElementById('selected-part-label').textContent = `${root.userData.itemName}:`;
    }
  }
});

// Обработка кнопок поворота 90, 180, 270, 360 градусов по горизонтали (ось Y)
rotButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    if (!state.selectedObject) return;
    const deg = Number(btn.dataset.deg);
    state.selectedObject.rotation.y = THREE.MathUtils.degToRad(deg === 360 ? 0 : deg);
    state.selectedObject.userData.rotationDeg = deg;
    updateRotateButtonsUI(deg);
  });
});

// Кнопка включения/выключения режима настройки мебели
const moveBtn = document.getElementById('toggle-move');
moveBtn.addEventListener('click', () => {
  state.moveEnabled = !state.moveEnabled;
  moveBtn.classList.toggle('active', state.moveEnabled);
  moveBtn.textContent = state.moveEnabled ? 'Настройка мебели: ВКЛ' : 'Настройка мебели: ВЫКЛ';
  if (!state.moveEnabled) {
    clearSelectedMovable();
  }
});

// === 5. ЛОГИКА ЦЕН И ИНТЕРФЕЙСА ===
function getSelectedFloorItem() {
  return CATALOG.floors.find(f => f.id === state.selectedFloor) || CATALOG.floors[0];
}

function getAllMovableItems() {
  return MOVABLE_CATEGORIES.flatMap(cat => CATALOG[cat]);
}

function calculateTotal() {
  let total = BASE_PRICE + getSelectedFloorItem().price;
  getAllMovableItems().forEach(item => {
    total += (quantities[item.id] || 0) * item.price;
  });
  return total;
}

function updatePriceUI() {
  document.getElementById('total-price').textContent = `${calculateTotal().toLocaleString('ru-RU')} ₽`;
}

function renderOptions() {
  const list = document.getElementById('options-list');
  list.innerHTML = '';

  // Вкладка «Полы»: выбор только одного варианта без счётчика
  if (state.activeTab === 'floors') {
    CATALOG.floors.forEach(item => {
      const isSelected = (item.id === state.selectedFloor);
      const div = document.createElement('div');
      div.className = `option-item single-select ${isSelected ? 'selected' : ''}`;
      div.innerHTML = `
        <div class="opt-info">
          <strong>${item.name}</strong>
          <span>${item.desc}</span>
        </div>
        <div class="opt-price-right">${item.price === 0 ? '0 ₽' : '+ ' + item.price.toLocaleString('ru-RU') + ' ₽'}</div>
      `;

      div.addEventListener('click', () => {
        state.selectedFloor = item.id;
        updateFloorVisibility();
        updatePriceUI();
        renderOptions();
      });

      list.appendChild(div);
    });
    return;
  }

  // Вкладки «Лавочки» и «Столы»: счётчик 0..10 шт.
  const items = CATALOG[state.activeTab];
  items.forEach(item => {
    const qty = quantities[item.id] || 0;
    const itemSubtotal = qty * item.price;

    const div = document.createElement('div');
    div.className = `option-item ${qty > 0 ? 'selected' : ''}`;
    div.innerHTML = `
      <div class="opt-info">
        <strong>${item.name}</strong>
        <span>${item.desc}</span>
        <span class="opt-price">${item.price.toLocaleString('ru-RU')} ₽ / шт.${qty > 0 ? ` · Сумма: ${itemSubtotal.toLocaleString('ru-RU')} ₽` : ''}</span>
      </div>
      <div class="qty-box">
        <button type="button" class="qty-btn" data-action="dec" data-id="${item.id}">−</button>
        <span class="qty-val">${qty}</span>
        <button type="button" class="qty-btn" data-action="inc" data-id="${item.id}">+</button>
      </div>
    `;

    list.appendChild(div);
  });

  list.querySelectorAll('.qty-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      const current = quantities[id] || 0;

      if (action === 'inc' && current < MAX_QTY) {
        quantities[id] = current + 1;
      } else if (action === 'dec' && current > 0) {
        quantities[id] = current - 1;
      }

      const itemObj = getAllMovableItems().find(x => x.id === id);
      if (itemObj) syncInstancesForItem(itemObj);

      updatePriceUI();
      renderOptions();
    });
  });
}

// Управление модальным окном комплектации и вкладками
const drawer = document.getElementById('drawer');
document.getElementById('open-drawer').addEventListener('click', () => {
  renderOptions();
  drawer.classList.add('open');
});
document.getElementById('close-drawer').addEventListener('click', () => drawer.classList.remove('open'));
drawer.addEventListener('click', (e) => { if (e.target === drawer) drawer.classList.remove('open'); });

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    renderOptions();
  });
});

// === 6. ПАНЕЛЬ ЗАКАЗА И ОТПРАВКА В FORMSPREE ===
const orderDrawer = document.getElementById('order-drawer');
const orderSummary = document.getElementById('order-summary');
const orderForm = document.getElementById('order-form');
const orderSuccess = document.getElementById('order-success');

function buildOrderSummaryText() {
  const lines = [`<strong>Базовая беседка:</strong> ${BASE_PRICE.toLocaleString('ru-RU')} ₽`];
  const floor = getSelectedFloorItem();
  if (floor.id !== 'none') {
    lines.push(`• ${floor.name} (${floor.price.toLocaleString('ru-RU')} ₽)`);
  }
  getAllMovableItems().forEach(item => {
    const qty = quantities[item.id] || 0;
    if (qty > 0) {
      lines.push(`• ${item.name} — ${qty} шт. (${(qty * item.price).toLocaleString('ru-RU')} ₽)`);
    }
  });
  lines.push(`<strong>Итого к расчёту: ${calculateTotal().toLocaleString('ru-RU')} ₽</strong>`);
  return lines.join('<br>');
}

document.getElementById('open-order').addEventListener('click', () => {
  orderSuccess.style.display = 'none';
  orderForm.style.display = 'block';
  orderSummary.innerHTML = buildOrderSummaryText();
  orderDrawer.classList.add('open');
});

document.getElementById('close-order').addEventListener('click', () => orderDrawer.classList.remove('open'));
orderDrawer.addEventListener('click', (e) => { if (e.target === orderDrawer) orderDrawer.classList.remove('open'); });

orderForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const firstName = document.getElementById('client-firstname').value.trim();
  const lastName = document.getElementById('client-lastname').value.trim();
  const phone = document.getElementById('client-phone').value.trim();
  const email = document.getElementById('client-email').value.trim();

  const floor = getSelectedFloorItem();
  const orderPayload = {
    customer: { firstName, lastName, phone, email },
    basePrice: BASE_PRICE,
    floor: floor.id !== 'none' ? { id: floor.id, name: floor.name, price: floor.price } : null,
    items: getAllMovableItems()
      .filter(item => (quantities[item.id] || 0) > 0)
      .map(item => ({
        id: item.id,
        name: item.name,
        qty: quantities[item.id],
        unitPrice: item.price,
        instances: spawnedInstances[item.id].map(obj => ({
          position: obj.position.toArray().map(n => Number(n.toFixed(2))),
          rotationDeg: obj.userData.rotationDeg || 360
        }))
      })),
    totalPrice: calculateTotal()
  };

  console.log('Заявка сформирована:', orderPayload);

  const submitBtn = orderForm.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Отправка...';
  }

  const floorSummaryLine = orderPayload.floor
    ? `${orderPayload.floor.name} (${orderPayload.floor.price.toLocaleString('ru-RU')} ₽)`
    : 'Без пола';

  const itemsSummaryLines = orderPayload.items.length
    ? orderPayload.items
        .map(it => {
          const coords = it.instances
            .map((inst, idx) => `#${idx + 1}: [${inst.position.join(', ')}], ${inst.rotationDeg}°`)
            .join('; ');
          return `- ${it.name}: ${it.qty} шт. (${(it.qty * it.unitPrice).toLocaleString('ru-RU')} ₽)${coords ? ` | поз.: ${coords}` : ''}`;
        })
        .join('\n')
    : '- Нет';

  const plainTextSummary = [
    `Клиент: ${firstName} ${lastName}`,
    `Телефон: ${phone}`,
    `Почта: ${email}`,
    `Базовая беседка: ${BASE_PRICE.toLocaleString('ru-RU')} ₽`,
    `Пол: ${floorSummaryLine}`,
    `Комплектация:\n${itemsSummaryLines}`,
    `Итого: ${orderPayload.totalPrice.toLocaleString('ru-RU')} ₽`
  ].join('\n');

  try {
    const response = await fetch(FORMSPREE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        name: `${firstName} ${lastName}`,
        phone,
        email,
        totalPrice: `${orderPayload.totalPrice.toLocaleString('ru-RU')} ₽`,
        summaryText: plainTextSummary,
        orderJson: JSON.stringify(orderPayload, null, 2)
      })
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    orderForm.style.display = 'none';
    orderSuccess.style.display = 'block';
    orderSuccess.innerHTML = `
      <strong>Заявка отправлена!</strong><br>
      ${firstName} ${lastName}, спасибо за конфигурацию на сумму <strong>${orderPayload.totalPrice.toLocaleString('ru-RU')} ₽</strong>.
      Менеджер свяжется с вами по телефону <strong>${phone}</strong> или почте <strong>${email}</strong> для уточнения деталей.
    `;
  } catch (err) {
    console.error('Ошибка отправки заявки в Formspree:', err);
    orderSuccess.style.display = 'block';
    orderSuccess.innerHTML = `
      <strong>Не удалось отправить заявку.</strong> Проверь интернет на устройстве и попробуй ещё раз.
    `;
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Отправить заказ';
    }
  }
});

// Адаптация под размер экрана
window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();