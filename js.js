
(() => {
  "use strict";

  const WIDTH = 1000;
  const DEFAULT_HEIGHT = 650;
  const DAY_SECONDS = 24 * 60 * 60;
  const RUN_DURATION_SECONDS = 5;
  const MAX_QUEUE_SLOTS = 3;
  const OPEN_START_SECONDS = 8 * 60 * 60;
  const OPEN_END_SECONDS = 20 * 60 * 60;
  let HEIGHT = DEFAULT_HEIGHT;
  let GRID = 20;
  const FLOORPLAN_WIDTH = 600;
  const FLOORPLAN_HEIGHT = 642;
  const FLOORPLAN_SCALE = Math.min((WIDTH - 40) / FLOORPLAN_WIDTH, (DEFAULT_HEIGHT - 40) / FLOORPLAN_HEIGHT);
  const FLOORPLAN_ORIGIN = {
    x: (WIDTH - FLOORPLAN_WIDTH * FLOORPLAN_SCALE) / 2,
    y: (DEFAULT_HEIGHT - FLOORPLAN_HEIGHT * FLOORPLAN_SCALE) / 2
  };
  let COLS = Math.ceil(WIDTH / GRID);
  let ROWS = Math.ceil(HEIGHT / GRID);
  const canvas = document.getElementById("floorCanvas");
  const ctx = canvas.getContext("2d");
  const byId = (id) => document.getElementById(id);
  const canvasWrap = byId("canvasWrap");

  let furniture = [];
  let walls = [];
  let selected = null;
  let activeTool = "select";
  let drag = null;
  let wallDraft = null;
  let spawnDraft = null;
  let floorImage = null;
  let basePlanImage = null;
  let zoom = 1;
  let sceneScale = 1;
  let sim = null;
  let animationFrame = 0;
  let lastFrame = 0;
  let lastUiUpdate = 0;

  const customerRoute = [];
  const waiterRoute = [];
  const doorSource = { x: 300, y: 638 };
  let customerSpawnPoint = null;
  let customerQueueDirection = null;
  const counterPickup = { x: 429, y: 442 };
  const stateNames = {
    walking: "Walking to a seat",
    waitingFood: "Waiting for food",
    eating: "Enjoying a meal",
    queued: "Waiting for a table",
    toCounter: "Picking up an order",
    toCustomer: "Delivering food",
    returning: "Heading back"
  };

  function planPoint(x, y) {
    if (floorImage) {
      return { x: x * WIDTH / FLOORPLAN_WIDTH, y: y * HEIGHT / FLOORPLAN_HEIGHT };
    }
    return {
      x: FLOORPLAN_ORIGIN.x + x * FLOORPLAN_SCALE,
      y: FLOORPLAN_ORIGIN.y + y * FLOORPLAN_SCALE
    };
  }

  function planCoordinates(point) {
    if (floorImage) {
      return { x: point.x * FLOORPLAN_WIDTH / WIDTH, y: point.y * FLOORPLAN_HEIGHT / HEIGHT };
    }
    return {
      x: (point.x - FLOORPLAN_ORIGIN.x) / FLOORPLAN_SCALE,
      y: (point.y - FLOORPLAN_ORIGIN.y) / FLOORPLAN_SCALE
    };
  }

  function getCustomerSpawnPoint() {
    return customerSpawnPoint || planPoint(doorSource.x, doorSource.y);
  }

  function getCustomerQueueDirection() {
    return customerQueueDirection || { x: 1, y: 0 };
  }

  function makeTable(x, y, rotation = 0, shape = "round", seatOffsets = null) {
    const table = { id: crypto.randomUUID(), type: "table", shape, x, y, w: (shape === "round" ? 56 : 78) * sceneScale, h: (shape === "round" ? 56 : 58) * sceneScale, rotation };
    furniture.push(table);
    const baseOffsets = seatOffsets || (shape === "round" ? [[-42, 0], [42, 0], [0, -42], [0, 42]] : [[-55, 0], [55, 0], [0, -45], [0, 45]]);
    for (const [baseX, baseY] of baseOffsets) {
      const dx = baseX * sceneScale;
      const dy = baseY * sceneScale;
      const point = rotatePoint(dx, dy, rotation);
      furniture.push({
        id: crypto.randomUUID(), type: "chair",
        x: x + point.x, y: y + point.y,
        rotation: Math.atan2(point.y, point.x) + Math.PI / 2,
        linkedTable: table.id,
        size: 1.15 * sceneScale,
        offsetX: dx,
        offsetY: dy
      });
    }
    return table;
  }

  function makeDivider(x, y, rotation = 0) {
    const divider = { id: crypto.randomUUID(), type: "divider", x, y, w: 150 * sceneScale, h: 16 * sceneScale, rotation };
    furniture.push(divider);
    return divider;
  }

  function initializeRoom() {
    furniture = [];
    for (const [x, y] of [[125, 590], [300, 590], [475, 590]]) {
      const position = planPoint(x, y);
      const seats = x === 300 ? [[-45, 0], [45, 0]] : [[-12, 34], [12, 34]];
      makeTable(position.x, position.y, 0, "round", seats);
    }
    for (const [x, y, rotation] of [
      [22, 410, Math.PI / 2], [22, 460, Math.PI / 2], [22, 510, Math.PI / 2],
      [550, 225, -Math.PI / 2], [550, 300, -Math.PI / 2], [550, 375, -Math.PI / 2],
      [172, 585, 0], [215, 585, 0], [437, 585, 0], [480, 585, 0]
    ]) {
      const position = planPoint(x, y);
      furniture.push({ id: crypto.randomUUID(), type: "chair", x: position.x, y: position.y, rotation, size: 2.5 });
    }
    selectItem(null);
  }

  function loadBaseFloorPlan() {
    const image = new Image();
    image.onload = () => {
      basePlanImage = image;
      draw();
    };
    image.onerror = () => setStatus("Floor plan unavailable", "The bundled restaurant image could not be loaded.");
    image.src = "assets/restaurant-floorplan.png";
  }

  function resizeSceneForFloorImage(image) {
    const oldImageScaleX = floorImage ? WIDTH / FLOORPLAN_WIDTH : FLOORPLAN_SCALE;
    const oldImageScaleY = floorImage ? HEIGHT / FLOORPLAN_HEIGHT : FLOORPLAN_SCALE;
    const nextHeight = WIDTH * image.height / image.width;
    const nextImageScaleX = WIDTH / FLOORPLAN_WIDTH;
    const nextImageScaleY = nextHeight / FLOORPLAN_HEIGHT;
    const sizeScale = Math.sqrt((nextImageScaleX / oldImageScaleX) * (nextImageScaleY / oldImageScaleY));

    HEIGHT = nextHeight;
    sceneScale *= sizeScale;
    GRID *= sizeScale;
    COLS = Math.ceil(WIDTH / GRID);
    ROWS = Math.ceil(HEIGHT / GRID);
    furniture = [];
    walls = [];
    customerRoute.length = 0;
    waiterRoute.length = 0;
    customerSpawnPoint = null;
    customerQueueDirection = null;
    wallDraft = null;
    spawnDraft = null;
    drag = null;
    sim = null;
    selectItem(null);
    setTool("select");
    cancelAnimationFrame(animationFrame);
    byId("resultsSection").hidden = true;
    byId("restartButton").hidden = true;
    byId("playButton").innerHTML = "<span>▶</span> Start service";
    byId("canvasOverlay").hidden = true;
    byId("liveDot").classList.remove("live");
    byId("floorSubtitle").textContent = "BUILD YOUR LAYOUT";
    byId("heatToggle").checked = false;
    byId("heatLegend").hidden = true;
    floorImage = image;
    canvasWrap.style.aspectRatio = `${image.width} / ${image.height}`;
  }

  function rotatePoint(x, y, angle) {
    return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
  }

  function getItem(id) {
    return furniture.find((item) => item.id === id);
  }

  function selectItem(item) {
    selected = item ? { id: item.id, type: item.type } : null;
    const label = selected
      ? `${selected.type === "counter" ? "Food counter" : selected.type === "divider" ? "Room separator" : selected.type[0].toUpperCase() + selected.type.slice(1)} selected`
      : "Nothing selected";
    byId("selectionLabel").textContent = label;
  }

  function setTool(tool) {
    activeTool = tool;
    for (const button of document.querySelectorAll(".tool-button")) {
      button.classList.toggle("active", button.dataset.tool === tool);
    }
    canvas.classList.toggle("tool-wall", tool === "wall");
    canvas.classList.toggle("tool-customerPath", tool === "customerPath");
    canvas.classList.toggle("tool-waiterPath", tool === "waiterPath");
    canvas.classList.toggle("tool-customerSpawn", tool === "customerSpawn");
    const hints = {
      select: "Drag tables, chairs and wall planks to move them. Drag an end to resize length, a side handle to resize thickness, or press R to rotate.",
      wall: "Drag across the floor to draw a wall plank. Wall planks block guests and staff.",
      customerPath: "Click customer-side floor to set route waypoints. Customers cannot enter the staff area.",
      waiterPath: "Click staff or customer-side floor to set waiter route waypoints.",
      customerSpawn: "Click customer-side floor to move the entrance, or drag to set the queue direction. Avoid furniture and walls."
    };
    byId("toolHint").textContent = hints[tool] || hints.select;
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width * WIDTH;
    const py = (event.clientY - rect.top) / rect.height * HEIGHT;
    return { x: (px - WIDTH / 2) / zoom + WIDTH / 2, y: (py - HEIGHT / 2) / zoom + HEIGHT / 2 };
  }

  function distanceToSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const denom = dx * dx + dy * dy;
    if (denom === 0) return Math.hypot(point.x - a.x, point.y - a.y);
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / denom));
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
  }

  function hitItem(point, item) {
    if (item.type === "chair") return Math.hypot(point.x - item.x, point.y - item.y) < Math.max(14 * sceneScale, 11 * (item.size || 1));
    if (item.type === "table" || item.type === "counter" || item.type === "divider") {
      const local = rotatePoint(point.x - item.x, point.y - item.y, -item.rotation);
      if (item.type === "table" && item.shape === "round") {
        return Math.hypot(local.x, local.y) <= item.w / 2 + 4;
      }
      return Math.abs(local.x) <= item.w / 2 + 4 && Math.abs(local.y) <= item.h / 2 + 4;
    }
    return false;
  }

  function findItemAt(point) {
    for (let i = furniture.length - 1; i >= 0; i--) {
      if (hitItem(point, furniture[i])) return furniture[i];
    }
    for (let i = walls.length - 1; i >= 0; i--) {
      if (distanceToSegment(point, walls[i].a, walls[i].b) < 14 * sceneScale) return walls[i];
    }
    return null;
  }

  function findWallHandleAt(point) {
    for (let i = walls.length - 1; i >= 0; i--) {
      const wall = walls[i];
      if (selected?.id !== wall.id) continue;
      for (const handle of wallHandlePoints(wall)) {
        if (Math.hypot(point.x - handle.point.x, point.y - handle.point.y) <= 11 * sceneScale) {
          return { wall, handle: handle.name };
        }
      }
    }
    return null;
  }

  function getWallThickness(wall) {
    return wall.thickness || 18 * sceneScale;
  }

  function wallHandlePoints(wall) {
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy) || 1;
    const center = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    const offset = getWallThickness(wall) / 2;
    const normal = { x: -dy / length, y: dx / length };
    return [
      { name: "a", point: wall.a },
      { name: "b", point: wall.b },
      { name: "thicknessPositive", point: { x: center.x + normal.x * offset, y: center.y + normal.y * offset } },
      { name: "thicknessNegative", point: { x: center.x - normal.x * offset, y: center.y - normal.y * offset } }
    ];
  }

  function handlePointerDown(event) {
    if (sim?.running) return;
    const point = canvasPoint(event);
    if (activeTool === "customerPath" || activeTool === "waiterPath") {
      const access = activeTool === "customerPath" ? "customer" : "all";
      if (!floorImage && !insideRestaurant(planCoordinates(point), access)) {
        setStatus(
          activeTool === "customerPath" ? "Customer route stays outside staff area" : "That route point is inside a wall or counter",
          "Place route waypoints on a walkable part of the floor."
        );
        return;
      }
      const route = activeTool === "customerPath" ? customerRoute : waiterRoute;
      if (route.length < 12) route.push(point);
      draw();
      return;
    }
    if (activeTool === "customerSpawn") {
      if (isBlocked(point.x, point.y, "customer")) {
        setStatus("Entrance must be on open floor", "Place it outside the staff area, tables, counters and walls.");
        return;
      }
      spawnDraft = { a: point, b: point };
      canvas.setPointerCapture(event.pointerId);
      draw();
      return;
    }
    if (activeTool === "wall") {
      wallDraft = { a: point, b: point };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    const wallHandle = activeTool === "select" ? findWallHandleAt(point) : null;
    if (wallHandle) {
      selectItem(wallHandle.wall);
      drag = {
        item: wallHandle.wall,
        handle: wallHandle.handle,
        start: point,
        original: {
          a: { ...wallHandle.wall.a },
          b: { ...wallHandle.wall.b },
          thickness: getWallThickness(wallHandle.wall)
        }
      };
      canvas.setPointerCapture(event.pointerId);
      draw();
      return;
    }
    const item = findItemAt(point);
    selectItem(item);
    if (item) {
      const original = item.type === "wall"
        ? { a: { ...item.a }, b: { ...item.b } }
        : { x: item.x, y: item.y };
      drag = { item, start: point, original };
      canvas.setPointerCapture(event.pointerId);
    }
    draw();
  }

  function handlePointerMove(event) {
    const point = canvasPoint(event);
    if (spawnDraft) {
      spawnDraft.b = point;
      draw();
      return;
    }
    if (wallDraft) {
      wallDraft.b = point;
      draw();
      return;
    }
    if (!drag) return;
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    if (drag.item.type === "wall") {
      if (drag.handle) {
        if (drag.handle === "thicknessPositive" || drag.handle === "thicknessNegative") {
          const dx = drag.original.b.x - drag.original.a.x;
          const dy = drag.original.b.y - drag.original.a.y;
          const length = Math.hypot(dx, dy) || 1;
          const centerX = (drag.original.a.x + drag.original.b.x) / 2;
          const centerY = (drag.original.a.y + drag.original.b.y) / 2;
          const sign = drag.handle === "thicknessPositive" ? 1 : -1;
          const normalX = -dy / length;
          const normalY = dx / length;
          const offset = ((point.x - centerX) * normalX + (point.y - centerY) * normalY) * sign;
          const thickness = Math.max(10 * sceneScale, Math.min(100 * sceneScale, offset * 2));
          const centerShift = sign * (thickness - drag.original.thickness) / 2;
          drag.item.a = {
            x: drag.original.a.x + normalX * centerShift,
            y: drag.original.a.y + normalY * centerShift
          };
          drag.item.b = {
            x: drag.original.b.x + normalX * centerShift,
            y: drag.original.b.y + normalY * centerShift
          };
          drag.item.thickness = thickness;
        } else {
          const other = drag.handle === "a" ? drag.item.b : drag.item.a;
          if (Math.hypot(point.x - other.x, point.y - other.y) >= 25 * sceneScale) {
            drag.item[drag.handle] = point;
          }
        }
      } else {
        drag.item.a = { x: drag.original.a.x + dx, y: drag.original.a.y + dy };
        drag.item.b = { x: drag.original.b.x + dx, y: drag.original.b.y + dy };
      }
    } else {
      const item = drag.item;
      item.x = drag.original.x + dx;
      item.y = drag.original.y + dy;
      if (item.type === "table") {
        for (const chair of furniture.filter((other) => other.type === "chair" && other.linkedTable === item.id)) {
          if (chair.offsetX === undefined) {
            const initial = rotatePoint(chair.x - drag.original.x, chair.y - drag.original.y, -item.rotation);
            chair.offsetX = initial.x;
            chair.offsetY = initial.y;
          }
          const rotated = rotatePoint(chair.offsetX, chair.offsetY, item.rotation);
          chair.x = item.x + rotated.x;
          chair.y = item.y + rotated.y;
        }
      } else if (item.type === "chair" && item.linkedTable) {
        const parent = getItem(item.linkedTable);
        if (parent) {
          const local = rotatePoint(item.x - parent.x, item.y - parent.y, -parent.rotation);
          item.offsetX = local.x;
          item.offsetY = local.y;
        }
      }
    }
    draw();
  }

  function handlePointerUp() {
    if (spawnDraft) {
      const { a, b } = spawnDraft;
      spawnDraft = null;
      customerSpawnPoint = a;
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      if (distance >= 20 * sceneScale && !isBlocked(b.x, b.y, "customer")) {
        customerQueueDirection = { x: (b.x - a.x) / distance, y: (b.y - a.y) / distance };
        setStatus("Entrance and queue set", "Guests will enter here and line up in the direction you dragged.");
      } else if (distance >= 20 * sceneScale) {
        setStatus("Entrance moved · queue unchanged", "Drag toward open customer floor to change the queue direction.");
      } else {
        setStatus("Customer entrance moved", "Drag from the entrance to set the direction of the queue.");
      }
      draw();
    }
    if (wallDraft) {
      if (Math.hypot(wallDraft.b.x - wallDraft.a.x, wallDraft.b.y - wallDraft.a.y) >= 25 * sceneScale) {
        const wall = { id: crypto.randomUUID(), type: "wall", thickness: 18 * sceneScale, a: wallDraft.a, b: wallDraft.b };
        walls.push(wall);
        selectItem(wall);
      }
      wallDraft = null;
      draw();
    }
    drag = null;
  }

  function addFurniture(type) {
    if (sim?.running) return;
    let item;
    if (type === "table") {
      const position = planPoint(65, 590);
      item = makeTable(position.x, position.y, 0, "round", [[-12, 34], [12, 34]]);
    } else if (type === "divider") {
      const position = planPoint(300, 560);
      item = makeDivider(position.x, position.y);
    } else {
      const tables = furniture.filter((other) => other.type === "table");
      const preferred = selected?.type === "table" ? getItem(selected.id) : null;
      const targets = [...tables]
        .filter((table) => table !== preferred)
        .sort((a, b) => {
          const center = planPoint(300, 350);
          return Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y);
        });
      if (preferred) targets.unshift(preferred);
      const seatOffsets = [[-58, -28], [-58, 28], [58, -28], [58, 28], [-58, -56], [-58, 56], [58, -56], [58, 56]]
        .map(([x, y]) => [x * sceneScale, y * sceneScale]);
      let target = null;
      let placement = null;
      for (const table of targets) {
        placement = seatOffsets
          .map(([x, y]) => ({ x, y }))
          .map((offset) => ({ offset, position: rotatePoint(offset.x, offset.y, table.rotation) }))
          .map(({ offset, position }) => ({ offset, x: table.x + position.x, y: table.y + position.y }))
          .find((candidate) =>
            candidate.x >= 30 * sceneScale && candidate.x <= WIDTH - 30 * sceneScale &&
            candidate.y >= 30 * sceneScale && candidate.y <= HEIGHT - 30 * sceneScale &&
            furniture.filter((other) => other.type === "chair")
              .every((chair) => Math.hypot(chair.x - candidate.x, chair.y - candidate.y) >= 22 * sceneScale)
          );
        if (placement) {
          target = table;
          break;
        }
      }
      if (target && placement) {
        item = {
          id: crypto.randomUUID(),
          type: "chair",
          x: placement.x,
          y: placement.y,
          rotation: target.rotation + Math.atan2(placement.offset.y, placement.offset.x) + Math.PI / 2,
          linkedTable: target.id,
          size: 1.15 * sceneScale,
          offsetX: placement.offset.x,
          offsetY: placement.offset.y
        };
        furniture.push(item);
      } else if (tables.length) {
        setStatus("No room for another chair", "Move a table or chair to make space, then add a seat.");
        return;
      } else {
        const position = planPoint(300, 350);
        item = { id: crypto.randomUUID(), type: "chair", x: position.x, y: position.y, rotation: 0, size: 1.2 * sceneScale };
        furniture.push(item);
      }
    }
    selectItem(item);
    setTool("select");
    draw();
  }

  function addWallPlank() {
    if (sim?.running) return;
    const center = { x: WIDTH / 2, y: HEIGHT / 2 };
    const halfLength = 60 * sceneScale;
    const wall = {
      id: crypto.randomUUID(),
      type: "wall",
      thickness: 18 * sceneScale,
      a: { x: center.x - halfLength, y: center.y },
      b: { x: center.x + halfLength, y: center.y }
    };
    walls.push(wall);
    selectItem(wall);
    setTool("select");
    draw();
  }

  function rotateSelected() {
    if (!selected || sim?.running) return;
    const item = selected.type === "wall" ? walls.find((wall) => wall.id === selected.id) : getItem(selected.id);
    if (!item) return;
    if (item.type === "wall") {
      const center = { x: (item.a.x + item.b.x) / 2, y: (item.a.y + item.b.y) / 2 };
      const half = Math.hypot(item.b.x - item.a.x, item.b.y - item.a.y) / 2;
      const angle = Math.atan2(item.b.y - item.a.y, item.b.x - item.a.x) + Math.PI / 2;
      item.a = { x: center.x - Math.cos(angle) * half, y: center.y - Math.sin(angle) * half };
      item.b = { x: center.x + Math.cos(angle) * half, y: center.y + Math.sin(angle) * half };
    } else if (item.type === "table") {
      item.rotation += Math.PI / 2;
      for (const chair of furniture.filter((other) => other.type === "chair" && other.linkedTable === item.id)) {
        if (chair.offsetX === undefined) {
          const local = rotatePoint(chair.x - item.x, chair.y - item.y, -(item.rotation - Math.PI / 2));
          chair.offsetX = local.x;
          chair.offsetY = local.y;
        }
        const position = rotatePoint(chair.offsetX, chair.offsetY, item.rotation);
        chair.x = item.x + position.x;
        chair.y = item.y + position.y;
        chair.rotation += Math.PI / 2;
      }
    } else {
      item.rotation = (item.rotation || 0) + Math.PI / 2;
    }
    draw();
  }

  function deleteSelected() {
    if (!selected || sim?.running) return;
    if (selected.type === "wall") {
      walls = walls.filter((wall) => wall.id !== selected.id);
    } else {
      const item = getItem(selected.id);
      if (item?.type === "table") furniture = furniture.filter((other) => other.id !== item.id && other.linkedTable !== item.id);
      else furniture = furniture.filter((other) => other.id !== selected.id);
    }
    selectItem(null);
    draw();
  }

  function makeRoute(from, to, waypoints = [], access = "all") {
    const points = [from, ...waypoints, to];
    const result = [];
    for (let i = 0; i < points.length - 1; i++) {
      const segment = findPath(points[i], points[i + 1], access);
      if (!segment) return null;
      result.push(...(i ? segment.slice(1) : segment));
    }
    return result;
  }

  function cellIndex(col, row) {
    return row * COLS + col;
  }

  function cellCenter(index) {
    return { x: (index % COLS + 0.5) * GRID, y: (Math.floor(index / COLS) + 0.5) * GRID };
  }

  function isBlocked(x, y, access = "all") {
    if (x < 13 * sceneScale || y < 13 * sceneScale || x > WIDTH - 13 * sceneScale || y > HEIGHT - 13 * sceneScale) return true;
    if (!floorImage && !insideRestaurant(planCoordinates({ x, y }), access)) return true;
    for (const item of furniture) {
      if (item.type !== "table" && item.type !== "counter" && item.type !== "divider") continue;
      const local = rotatePoint(x - item.x, y - item.y, -item.rotation);
      const clearance = (item.type === "divider" ? 8 : 9) * sceneScale;
      if (item.type === "table" && item.shape === "round") {
        if (Math.hypot(local.x, local.y) < item.w / 2 + clearance) return true;
        continue;
      }
      if (Math.abs(local.x) < item.w / 2 + clearance && Math.abs(local.y) < item.h / 2 + clearance) return true;
    }
    for (const wall of walls) {
      if (distanceToSegment({ x, y }, wall.a, wall.b) < getWallThickness(wall) / 2 + 2 * sceneScale) return true;
    }
    return false;
  }

  function insideRestaurant(point, access = "all") {
    if (point.x < 0 || point.x > FLOORPLAN_WIDTH || point.y < 0 || point.y > FLOORPLAN_HEIGHT) return false;
    const frontFloor = point.y >= 550;
    const westFloor = point.y >= 260 && point.y < 550 && point.x <= 42;
    const eastFloor = point.y >= 160 && point.y < 550 && point.x >= 515;
    const customerFloor = frontFloor || westFloor || eastFloor;
    if (access === "customer") return customerFloor;
    if (customerFloor) return true;

    const staffRoom = point.y >= 155 && point.y < 480 &&
      (point.y < 260 ? point.x >= 155 && point.x <= 447 : point.x >= 97 && point.x <= 447);
    const staffPassage = point.y >= 480 && point.y < 550 && point.x >= 241 && point.x <= 365;
    return staffRoom || staffPassage;
  }

  function nearestOpenCell(point, access = "all") {
    let col = Math.max(0, Math.min(COLS - 1, Math.floor(point.x / GRID)));
    let row = Math.max(0, Math.min(ROWS - 1, Math.floor(point.y / GRID)));
    if (!isBlocked((col + 0.5) * GRID, (row + 0.5) * GRID, access)) return cellIndex(col, row);
    for (let radius = 1; radius < Math.max(COLS, ROWS); radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
          const c = col + dx;
          const r = row + dy;
          if (c >= 0 && c < COLS && r >= 0 && r < ROWS && !isBlocked((c + 0.5) * GRID, (r + 0.5) * GRID, access)) {
            return cellIndex(c, r);
          }
        }
      }
    }
    return null;
  }

  function findPath(startPoint, endPoint, access = "all") {
    const start = nearestOpenCell(startPoint, access);
    const end = nearestOpenCell(endPoint, access);
    if (start === null || end === null) return null;
    const destination = isBlocked(endPoint.x, endPoint.y, access) ? cellCenter(end) : endPoint;
    if (start === end) return [destination];

    const open = new Set([start]);
    const cameFrom = new Map();
    const costs = new Map([[start, 0]]);
    const estimated = new Map([[start, heuristic(start, end)]]);
    const directions = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    let iterations = 0;

    while (open.size && iterations++ < COLS * ROWS * 4) {
      let current = null;
      let best = Infinity;
      for (const node of open) {
        const score = estimated.get(node) ?? Infinity;
        if (score < best) { best = score; current = node; }
      }
      if (current === end) {
        const path = [end];
        while (cameFrom.has(path[0])) path.unshift(cameFrom.get(path[0]));
        return path.slice(1).map(cellCenter).concat([destination]);
      }
      open.delete(current);
      const col = current % COLS;
      const row = Math.floor(current / COLS);
      for (const [dx, dy, step] of directions) {
        const nextCol = col + dx;
        const nextRow = row + dy;
        if (nextCol < 0 || nextCol >= COLS || nextRow < 0 || nextRow >= ROWS) continue;
        const x = (nextCol + 0.5) * GRID;
        const y = (nextRow + 0.5) * GRID;
        if (isBlocked(x, y, access)) continue;
        if (dx && dy && (isBlocked((col + dx + 0.5) * GRID, (row + 0.5) * GRID, access) || isBlocked((col + 0.5) * GRID, (row + dy + 0.5) * GRID, access))) continue;
        const neighbor = cellIndex(nextCol, nextRow);
        const tentative = (costs.get(current) ?? Infinity) + step;
        if (tentative < (costs.get(neighbor) ?? Infinity)) {
          cameFrom.set(neighbor, current);
          costs.set(neighbor, tentative);
          estimated.set(neighbor, tentative + heuristic(neighbor, end));
          open.add(neighbor);
        }
      }
    }
    return null;
  }

  function heuristic(a, b) {
    return Math.hypot(a % COLS - b % COLS, Math.floor(a / COLS) - Math.floor(b / COLS));
  }

  function moveAgent(agent, dt) {
    if (!agent.path?.length) return true;
    let budget = agent.speed * dt;
    while (budget > 0 && agent.path.length) {
      const target = agent.path[0];
      const distance = Math.hypot(target.x - agent.x, target.y - agent.y);
      const travelled = Math.min(distance, budget);
      if (travelled > 0) {
        const from = { x: agent.x, y: agent.y };
        const ratio = travelled / distance;
        agent.x += (target.x - agent.x) * ratio;
        agent.y += (target.y - agent.y) * ratio;
        recordHeatAlongSegment(from, agent, travelled / agent.speed);
        agent.movedThisTick = true;
      }
      if (distance <= budget) {
        agent.path.shift();
        budget -= travelled;
      } else {
        budget = 0;
      }
    }
    return agent.path.length === 0;
  }

  function recordHeatAlongSegment(from, to, elapsed) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const samples = Math.max(1, Math.ceil(distance / Math.max(GRID, 1)));
    for (let sample = 0; sample < samples; sample++) {
      const progress = (sample + 0.5) / samples;
      const x = from.x + (to.x - from.x) * progress;
      const y = from.y + (to.y - from.y) * progress;
      const col = Math.max(0, Math.min(COLS - 1, Math.floor(x / GRID)));
      const row = Math.max(0, Math.min(ROWS - 1, Math.floor(y / GRID)));
      sim.heat[cellIndex(col, row)] += elapsed / samples;
    }
  }

  function planAgent(agent, destination, route = [], access = agent.role || "all") {
    agent.path = makeRoute({ x: agent.x, y: agent.y }, destination, route, access);
    return Boolean(agent.path);
  }

  function waiterApproachPoint(customer) {
    const chair = getItem(customer.seatId);
    const table = chair?.linkedTable ? getItem(chair.linkedTable) : null;
    if (!table) return { x: customer.x + 22 * sceneScale, y: customer.y };
    const dx = chair.x - table.x;
    const dy = chair.y - table.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: customer.x + dx / length * 24 * sceneScale, y: customer.y + dy / length * 24 * sceneScale };
  }

  function sendWaiterBack(waiter) {
    const pickup = planPoint(counterPickup.x, counterPickup.y);
    waiter.state = "returning";
    if (!planAgent(waiter, pickup, waiterRoute.slice().reverse())) {
      waiter.state = "blocked";
      waiter.customerId = null;
      setStatus("Route blocked", "A waiter cannot return to the food counter. End service or adjust the floor afterward.");
    }
  }

  function buildArrivalSchedule(days, guestLimit, spreadValue) {
    const dayForGuest = [];
    const dayCounts = new Array(days).fill(0);
    for (let guest = 0; guest < guestLimit; guest++) {
      const day = Math.min(days - 1, Math.floor((guest + 0.5) * days / guestLimit));
      dayForGuest.push(day);
      dayCounts[day]++;
    }

    const openDuration = OPEN_END_SECONDS - OPEN_START_SECONDS;
    const spread = 0.15 + ((spreadValue - 1) / 9) * 0.85;
    const arrivalWindow = openDuration * spread;
    const windowOffset = (openDuration - arrivalWindow) / 2;
    const guestsPlacedPerDay = new Array(days).fill(0);
    return dayForGuest.map((day) => {
      const position = guestsPlacedPerDay[day]++;
      return day * DAY_SECONDS + OPEN_START_SECONDS + windowOffset +
        arrivalWindow * ((position + 0.5) / dayCounts[day]);
    });
  }

  function createRun() {
    const tableChairs = furniture.filter((item) => item.type === "chair");
    if (!tableChairs.length) {
      setStatus("Add some chairs first", "Place at least one seat before starting service.");
      return;
    }
    const entrance = getCustomerSpawnPoint();
    if (isBlocked(entrance.x, entrance.y, "customer")) {
      setStatus("Customer entrance is blocked", "Move it to clear customer-side floor before starting service.");
      return;
    }
    const days = boundedInput("daysInput", 1, 30);
    const guestLimit = boundedInput("customersInput", 1, 100);
    const arrivalSpread = Number(byId("arrivalInput").value);
    const totalSimSeconds = days * DAY_SECONDS;
    const speed = totalSimSeconds / RUN_DURATION_SECONDS;
    sim = {
      running: true,
      started: false,
      elapsed: 0,
      realElapsed: 0,
      realDuration: RUN_DURATION_SECONDS,
      days,
      totalSimSeconds,
      speed,
      spawnCount: 0,
      guestLimit,
      arrivalSchedule: buildArrivalSchedule(days, guestLimit, arrivalSpread),
      diningTime: Number(byId("diningInput").value),
      customers: [],
      waiters: [],
      unreachableSeats: new Set(),
      heat: new Float32Array(COLS * ROWS),
      jams: new Float32Array(COLS * ROWS),
      waits: [],
      served: 0,
      jamSeconds: 0
    };
    const waiterCount = boundedInput("waitersInput", 1, 8);
    for (let i = 0; i < waiterCount; i++) {
      const position = planPoint(counterPickup.x - 12 + i * 10, counterPickup.y);
      const x = position.x;
      const y = position.y;
      const waiter = { id: i, role: "staff", x, y, home: { x, y }, speed: 112 * sceneScale, state: "idle", path: [], customerId: null, pause: 0 };
      sim.waiters.push(waiter);
    }
    byId("resultsSection").hidden = true;
    byId("playButton").innerHTML = "<span>■</span> End service";
    byId("restartButton").hidden = true;
    byId("canvasOverlay").hidden = false;
    byId("liveDot").classList.add("live");
    byId("floorSubtitle").textContent = "MULTI-DAY SIMULATION";
    byId("canvasMessage").classList.add("hidden");
    byId("heatToggle").checked = false;
    byId("heatLegend").hidden = true;
    document.querySelectorAll(".tool-button, #addTable, #addChair, #addDivider, #addWallPlank, #rotateButton, #deleteButton, #floorPlanInput, #clearPathsButton, #daysInput, #customersInput, #waitersInput, #arrivalInput, #diningInput, [data-step]").forEach((el) => { el.disabled = true; });
    updateRunDisplay();
    setStatus("Simulation is live", `${days} days · ${guestLimit} total guests · ${Math.round(speed).toLocaleString()}× speed`);
    lastFrame = performance.now();
    cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(tick);
    draw();
  }

  function boundedInput(id, min, max) {
    const input = byId(id);
    const value = Math.max(min, Math.min(max, Math.round(Number(input.value) || min)));
    input.value = value;
    return value;
  }

  function getQueuePosition(slot) {
    const entrance = getCustomerSpawnPoint();
    const direction = getCustomerQueueDirection();
    const spacing = 28 * sceneScale;
    for (let distance = Math.min(slot, MAX_QUEUE_SLOTS); distance > 0; distance--) {
      const candidate = {
        x: entrance.x + direction.x * spacing * distance,
        y: entrance.y + direction.y * spacing * distance
      };
      if (!isBlocked(candidate.x, candidate.y, "customer")) return { ...candidate, slot: distance };
    }
    return { ...entrance, slot: 0 };
  }

  function spawnCustomer() {
    const chairs = furniture.filter((item) => item.type === "chair");
    const guestIndex = sim.spawnCount++;
    const waitingCount = sim.customers.filter((customer) => customer.state === "queued").length;
    const queuePosition = getQueuePosition(waitingCount);
    const entrance = queuePosition;
    const customer = {
      id: guestIndex,
      role: "customer",
      x: entrance.x,
      y: entrance.y,
      state: "queued",
      speed: 81 * sceneScale,
      path: [],
      arrivedAt: sim.elapsed,
      seatId: null,
      color: ["#568f70", "#8a9d58", "#5393a0", "#9b765c"][guestIndex % 4],
      waitLogged: false
    };
    sim.customers.push(customer);
    const seat = chairs.find((chair) => !sim.unreachableSeats.has(chair.id) && !sim.customers.some((other) => other !== customer && other.seatId === chair.id));
    if (seat) assignSeat(customer, seat);
  }

  function assignSeat(customer, chair) {
    customer.seatId = chair.id;
    customer.state = "walking";
    customer.wait = Math.max(0, sim.elapsed - customer.arrivedAt);
    if (!customer.waitLogged) {
      sim.waits.push(customer.wait);
      customer.waitLogged = true;
    }
    if (!planAgent(customer, { x: chair.x, y: chair.y }, customerRoute)) {
      customer.state = "blocked";
      customer.seatId = null;
      sim.unreachableSeats.add(chair.id);
      if (customer.waitLogged) {
        sim.waits.pop();
        customer.waitLogged = false;
      }
      setStatus("Route blocked", "A guest cannot reach that seat. End service or adjust the floor afterward.");
    }
  }

  function freeSeat() {
    const occupied = new Set(sim.customers.filter((customer) => customer.seatId !== null).map((customer) => customer.seatId));
    return furniture.find((item) => item.type === "chair" && !occupied.has(item.id) && !sim.unreachableSeats.has(item.id));
  }

  function updateSimulation(dt) {
    const congestionStep = Math.min(dt, 1);
    for (const agent of [...sim.customers, ...sim.waiters]) agent.movedThisTick = false;
    while (sim.spawnCount < sim.guestLimit && sim.elapsed >= sim.arrivalSchedule[sim.spawnCount]) {
      spawnCustomer();
    }

    for (const customer of sim.customers) {
      if (customer.state === "queued") {
        const seat = freeSeat();
        if (seat) assignSeat(customer, seat);
      } else if (customer.state === "walking" && moveAgent(customer, dt)) {
        customer.state = "waitingFood";
      } else if (customer.state === "eating") {
        customer.eatTimer -= dt;
        if (customer.eatTimer <= 0) {
          customer.state = "leaving";
          customer.seatId = null;
          customer.seat = null;
          customer.path = makeRoute(
            { x: customer.x, y: customer.y },
            getCustomerSpawnPoint(),
            customerRoute.slice().reverse(),
            "customer"
          );
        }
      } else if (customer.state === "leaving" && moveAgent(customer, dt)) {
        customer.state = "done";
        sim.served++;
      }
    }

    for (const waiter of sim.waiters) {
      if (waiter.state === "idle") {
        const order = sim.customers.find((customer) => customer.state === "waitingFood" && !sim.waiters.some((other) => other.customerId === customer.id));
        if (order) {
          waiter.customerId = order.id;
          waiter.state = "toCounter";
          const pickup = planPoint(counterPickup.x, counterPickup.y);
          if (!planAgent(waiter, pickup, waiterRoute)) {
            waiter.state = "blocked";
            waiter.customerId = null;
            setStatus("Route blocked", "A waiter cannot reach the food counter. End service or adjust the floor afterward.");
          }
        }
      } else if (waiter.state === "toCounter" && moveAgent(waiter, dt)) {
        waiter.pause = 1.2;
        waiter.state = "pickup";
      } else if (waiter.state === "pickup") {
        waiter.pause -= dt;
        if (waiter.pause <= 0) {
          const customer = sim.customers.find((guest) => guest.id === waiter.customerId);
          if (customer && customer.state === "waitingFood") {
            waiter.state = "toCustomer";
            if (!planAgent(waiter, waiterApproachPoint(customer), waiterRoute)) {
              waiter.state = "blocked";
              waiter.customerId = null;
              setStatus("Route blocked", "A waiter cannot reach a guest. End service or adjust the floor afterward.");
            }
          } else sendWaiterBack(waiter);
        }
      } else if (waiter.state === "toCustomer" && moveAgent(waiter, dt)) {
        const customer = sim.customers.find((guest) => guest.id === waiter.customerId);
        if (customer && customer.state === "waitingFood") {
          customer.state = "eating";
          customer.eatTimer = sim.diningTime;
        }
        sendWaiterBack(waiter);
      } else if (waiter.state === "returning" && moveAgent(waiter, dt)) {
        waiter.state = "idle";
        waiter.customerId = null;
      }
    }

    const activeAgents = [...sim.customers.filter((customer) => customer.state !== "done"), ...sim.waiters];
    for (const agent of activeAgents) {
      const col = Math.max(0, Math.min(COLS - 1, Math.floor(agent.x / GRID)));
      const row = Math.max(0, Math.min(ROWS - 1, Math.floor(agent.y / GRID)));
      if (!agent.movedThisTick) sim.heat[cellIndex(col, row)] += dt;
    }
    let congestion = false;
    for (let i = 0; i < activeAgents.length; i++) {
      for (let j = i + 1; j < activeAgents.length; j++) {
        const a = activeAgents[i];
        const b = activeAgents[j];
        if (Math.hypot(a.x - b.x, a.y - b.y) < 25 * sceneScale && (a.movedThisTick || b.movedThisTick)) {
          congestion = true;
          const col = Math.max(0, Math.min(COLS - 1, Math.floor(((a.x + b.x) / 2) / GRID)));
          const row = Math.max(0, Math.min(ROWS - 1, Math.floor(((a.y + b.y) / 2) / GRID)));
          sim.jams[cellIndex(col, row)] += congestionStep;
        }
      }
    }
    const queued = sim.customers.filter((customer) => customer.state === "queued");
    if (queued.length >= 3) {
      congestion = true;
      for (const customer of queued) {
        const col = Math.max(0, Math.min(COLS - 1, Math.floor(customer.x / GRID)));
        const row = Math.max(0, Math.min(ROWS - 1, Math.floor(customer.y / GRID)));
        sim.jams[cellIndex(col, row)] += congestionStep * 0.5;
      }
    }
    if (congestion) sim.jamSeconds += congestionStep;

  }

  function tick(now) {
    if (!sim?.running) return;
    const realDt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    const realStep = Math.min(realDt, sim.realDuration - sim.realElapsed);
    sim.realElapsed += realStep;
    const dt = Math.min(sim.totalSimSeconds - sim.elapsed, realStep * sim.speed);
    sim.elapsed += dt;
    updateSimulation(dt);
    if (sim.realElapsed >= sim.realDuration) finishService();
    if (now - lastUiUpdate > 160) {
      updateRunDisplay();
      lastUiUpdate = now;
    }
    draw();
    if (sim?.running) animationFrame = requestAnimationFrame(tick);
  }

  function finishService() {
    if (!sim?.running) return;
    sim.running = false;
    cancelAnimationFrame(animationFrame);
    byId("canvasOverlay").hidden = true;
    byId("liveDot").classList.remove("live");
    byId("floorSubtitle").textContent = "SIMULATION COMPLETE";
    byId("playButton").innerHTML = "<span>▶</span> Start service";
    byId("restartButton").hidden = false;
    document.querySelectorAll(".tool-button, #addTable, #addChair, #addDivider, #addWallPlank, #rotateButton, #deleteButton, #floorPlanInput, #clearPathsButton, #daysInput, #customersInput, #waitersInput, #arrivalInput, #diningInput, [data-step]").forEach((el) => { el.disabled = false; });
    showResults();
    const served = sim.served;
    const completedDays = Math.min(sim.days, sim.elapsed / DAY_SECONDS);
    setStatus(
      "Simulation complete",
      `${served} of ${sim.guestLimit} guests served · ${completedDays.toFixed(1)} of ${sim.days} days simulated`
    );
    draw();
  }

  function showResults() {
    const outstandingWaits = sim.customers
      .filter((customer) => customer.state === "queued" || customer.state === "blocked")
      .map((customer) => Math.max(0, sim.elapsed - customer.arrivedAt));
    const recordedWaits = [...sim.waits, ...outstandingWaits];
    const avgWait = recordedWaits.length ? recordedWaits.reduce((sum, value) => sum + value, 0) / recordedWaits.length : 0;
    let busiest = -1;
    let peak = 0;
    for (let i = 0; i < sim.heat.length; i++) {
      const score = sim.heat[i] + sim.jams[i] * 2;
      if (score > peak) { peak = score; busiest = i; }
    }
    const location = busiest >= 0 && peak > 2 ? areaName(cellCenter(busiest)) : "—";
    byId("servedResult").innerHTML = `${sim.served} <em>/ ${sim.guestLimit}</em>`;
    byId("servedNote").textContent = sim.served === sim.guestLimit ? "Every guest made it through service" : `${sim.guestLimit - sim.served} guests still waiting or not served`;
    byId("waitResult").innerHTML = `${Math.round(avgWait)} <em>sec</em>`;
    byId("jamResult").textContent = location;
    byId("jamNote").textContent = peak > 2 ? `${Math.round(sim.jamSeconds)} sec of congestion during service` : "No significant traffic jams";
    byId("resultDuration").textContent = `${sim.days} DAY${sim.days === 1 ? "" : "S"} · ${sim.realElapsed.toFixed(1)} SEC`;
    byId("resultsSection").hidden = false;
    byId("heatToggle").checked = true;
    byId("heatLegend").hidden = false;
    byId("resultsSection").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function areaName(point) {
    if (!floorImage) {
      const source = planCoordinates(point);
      if (source.y >= 550) return "Front dining area";
      if (source.x <= 42) return "West-side seats";
      if (source.x >= 515) return "East-side seats";
      return "Staff area";
    }
    if (point.y < 140) return point.x < 380 ? "West counter" : point.x > 650 ? "East counter" : "Counter";
    if (point.y > 560) return "Entrance";
    if (point.x < 350) return "West tables";
    if (point.x > 650) return "East tables";
    return point.y < 340 ? "Center aisle" : "Dining aisle";
  }

  function updateRunDisplay() {
    const day = Math.min(sim.days, Math.floor(sim.elapsed / DAY_SECONDS) + 1);
    const hour = Math.floor(sim.elapsed % DAY_SECONDS / 3600);
    const minute = Math.floor(sim.elapsed % 3600 / 60);
    byId("overlayText").textContent = `DAY ${day}/${sim.days} · ${hour >= 6 && hour < 18 ? "DAY" : "NIGHT"}`;
    byId("elapsedLabel").textContent = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    byId("speedLabel").textContent = `×${Math.round(sim.speed).toLocaleString()}`;
  }

  function getNightIntensity() {
    const hour = sim.elapsed % DAY_SECONDS / 3600;
    if (hour < 4 || hour >= 20) return 1;
    if (hour < 6) return (6 - hour) / 2;
    if (hour >= 18) return (hour - 18) / 2;
    return 0;
  }

  function drawDayNightOverlay() {
    const intensity = getNightIntensity();
    if (intensity <= 0) return;
    ctx.fillStyle = `rgba(18, 30, 48, ${0.28 * intensity})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  function setStatus(title, message) {
    const status = byId("runStatus");
    status.querySelector("strong").textContent = title;
    status.querySelector("small").textContent = message;
  }

  function draw() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(rect.width * dpr);
    const pixelHeight = Math.round(rect.height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(pixelWidth / WIDTH, 0, 0, pixelHeight / HEIGHT, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "#f7f8f5";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.save();
    ctx.translate(WIDTH / 2, HEIGHT / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-WIDTH / 2, -HEIGHT / 2);
    drawRoom();
    drawUploadedPlan();
    if (byId("heatToggle").checked && sim) drawHeatmap();
    drawRoutes();
    drawWalls();
    drawFurniture();
    drawCustomerEntrance();
    if (wallDraft) drawWallSegment(wallDraft, true);
    if (sim) drawAgents();
    if (sim?.running) drawDayNightOverlay();
    ctx.restore();
    byId("canvasMessage").classList.toggle("hidden", furniture.length > 0 || Boolean(floorImage) || walls.length > 0);
  }

  function drawRoom() {
    ctx.fillStyle = "#92918d";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (basePlanImage && !floorImage) {
      ctx.save();
      ctx.shadowColor = "#1c201c45";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      roundedRect(
        FLOORPLAN_ORIGIN.x,
        FLOORPLAN_ORIGIN.y,
        FLOORPLAN_WIDTH * FLOORPLAN_SCALE,
        FLOORPLAN_HEIGHT * FLOORPLAN_SCALE,
        3,
        "#777875"
      );
      ctx.restore();
      ctx.drawImage(
        basePlanImage,
        FLOORPLAN_ORIGIN.x,
        FLOORPLAN_ORIGIN.y,
        FLOORPLAN_WIDTH * FLOORPLAN_SCALE,
        FLOORPLAN_HEIGHT * FLOORPLAN_SCALE
      );
      drawFloorplanChairCleanup();
      drawStaffAreaLabel();
      return;
    }
    ctx.save();
    ctx.shadowColor = "#24352b12";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
    roundedRect(15, 15, WIDTH - 30, HEIGHT - 30, 8, "#fffefa");
    ctx.restore();
    ctx.strokeStyle = "#e5e9e3";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(15, 15, WIDTH - 30, HEIGHT - 30);
    ctx.save();
    ctx.strokeStyle = "#edefea";
    ctx.lineWidth = 1;
    for (let x = 40; x < WIDTH - 15; x += 80) {
      ctx.beginPath(); ctx.moveTo(x, 16); ctx.lineTo(x, HEIGHT - 16); ctx.stroke();
    }
    for (let y = 40; y < HEIGHT - 15; y += 80) {
      ctx.beginPath(); ctx.moveTo(16, y); ctx.lineTo(WIDTH - 16, y); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCustomerEntrance() {
    const entrance = getCustomerSpawnPoint();
    const direction = getCustomerQueueDirection();
    const lineLength = MAX_QUEUE_SLOTS;
    ctx.save();
    ctx.lineCap = "round";
    ctx.setLineDash([4 * sceneScale, 5 * sceneScale]);
    ctx.strokeStyle = "rgba(71,116,82,.45)";
    ctx.lineWidth = 2 * sceneScale;
    ctx.beginPath();
    ctx.moveTo(entrance.x, entrance.y);
    let lastQueueSlot = 0;
    const queuePositions = [];
    for (let slot = 1; slot <= lineLength; slot++) {
      const position = getQueuePosition(slot);
      if (position.slot <= lastQueueSlot) break;
      lastQueueSlot = position.slot;
      queuePositions.push(position);
      ctx.lineTo(position.x, position.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const position of queuePositions) {
      ctx.beginPath();
      ctx.arc(position.x, position.y, 5 * sceneScale, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(71,116,82,.42)";
      ctx.fill();
    }
    const acrossX = -direction.y;
    const acrossY = direction.x;
    ctx.strokeStyle = "#477452";
    ctx.lineWidth = 4 * sceneScale;
    ctx.beginPath();
    ctx.moveTo(entrance.x - acrossX * 24 * sceneScale, entrance.y - acrossY * 24 * sceneScale);
    ctx.lineTo(entrance.x + acrossX * 24 * sceneScale, entrance.y + acrossY * 24 * sceneScale);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(entrance.x, entrance.y, 9 * sceneScale, 0, Math.PI * 2);
    ctx.fillStyle = "#fffdf7";
    ctx.fill();
    ctx.strokeStyle = "#477452";
    ctx.lineWidth = 2 * sceneScale;
    ctx.stroke();
    roundedRect(entrance.x - 43 * sceneScale, entrance.y - 22 * sceneScale, 86 * sceneScale, 15 * sceneScale, 5 * sceneScale, "rgba(255,253,247,.94)");
    ctx.fillStyle = "#477452";
    ctx.font = `700 ${8 * sceneScale}px 'DM Sans', sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("CUSTOMER ENTRY", entrance.x, entrance.y - 14 * sceneScale);
    if (spawnDraft) {
      ctx.setLineDash([4 * sceneScale, 4 * sceneScale]);
      ctx.strokeStyle = "#477452";
      ctx.lineWidth = 2 * sceneScale;
      ctx.beginPath();
      ctx.moveTo(spawnDraft.a.x, spawnDraft.a.y);
      ctx.lineTo(spawnDraft.b.x, spawnDraft.b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawStaffAreaLabel() {
    const center = planPoint(300, 205);
    ctx.save();
    roundedRect(center.x - 41, center.y - 9, 82, 18, 5, "rgba(43,48,44,.68)");
    ctx.fillStyle = "#f4f2eb";
    ctx.font = "700 8px 'DM Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("STAFF ONLY", center.x, center.y);
    ctx.restore();
  }

  function drawFloorplanChairCleanup() {
    const patches = [
      { source: [0, 280], width: 42, height: 48, targets: [[0, 392], [0, 443], [0, 493]] },
      { source: [525, 412], width: 62, height: 64, targets: [[518, 190], [518, 264], [518, 338]] },
      { source: [250, 558], width: 46, height: 58, targets: [[150, 558], [195, 558], [426, 558], [471, 558]] }
    ];
    for (const patch of patches) {
      for (const [x, y] of patch.targets) {
        const destination = planPoint(x, y);
        ctx.drawImage(
          basePlanImage,
          patch.source[0],
          patch.source[1],
          patch.width,
          patch.height,
          destination.x,
          destination.y,
          patch.width * FLOORPLAN_SCALE,
          patch.height * FLOORPLAN_SCALE
        );
      }
    }
  }

  function drawUploadedPlan() {
    if (!floorImage) return;
    ctx.drawImage(floorImage, 0, 0, WIDTH, HEIGHT);
  }

  function drawHeatmap() {
    const max = Math.max(1, ...sim.heat);
    for (let i = 0; i < sim.heat.length; i++) {
      const value = sim.heat[i];
      if (value < 0.22) continue;
      const jam = sim.jams[i] > 0.4;
      const intensity = Math.min(1, value / max + (jam ? 0.42 : 0));
      const color = jam || intensity > 0.78 ? [230, 83, 69] : intensity > 0.52 ? [237, 184, 66] : intensity > 0.27 ? [79, 175, 102] : [53, 157, 194];
      const center = cellCenter(i);
      ctx.fillStyle = `rgba(${color[0]},${color[1]},${color[2]},${0.1 + intensity * 0.24})`;
      ctx.beginPath();
      ctx.arc(center.x, center.y, GRID * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawRoutes() {
    drawRouteLine(customerRoute, "#5b9074");
    drawRouteLine(waiterRoute, "#dba04f");
  }

  function drawRouteLine(route, color) {
    if (!route.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * sceneScale;
    ctx.setLineDash([6 * sceneScale, 5 * sceneScale]);
    ctx.globalAlpha = 0.74;
    ctx.beginPath();
    ctx.moveTo(route[0].x, route[0].y);
    for (let i = 1; i < route.length; i++) ctx.lineTo(route[i].x, route[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
    route.forEach((point, i) => {
      ctx.beginPath(); ctx.arc(point.x, point.y, 4 * sceneScale, 0, Math.PI * 2);
      ctx.fillStyle = "#fff"; ctx.fill();
      ctx.lineWidth = 2 * sceneScale; ctx.strokeStyle = color; ctx.stroke();
      ctx.fillStyle = color; ctx.font = `700 ${7 * sceneScale}px 'DM Sans', sans-serif`; ctx.textAlign = "center";
      ctx.fillText(String(i + 1), point.x, point.y + 2.5 * sceneScale);
    });
    ctx.restore();
  }

  function drawWalls() {
    for (const wall of walls) drawWallSegment(wall, false);
  }

  function drawWallSegment(wall, draft) {
    const selectedWall = selected?.id === wall.id;
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy);
    const normalX = length ? -dy / length : 0;
    const normalY = length ? dx / length : 1;
    const thickness = getWallThickness(wall);
    ctx.save();
    ctx.lineCap = "square";
    if (selectedWall) {
      ctx.strokeStyle = "#40875b";
      ctx.lineWidth = thickness + 5 * sceneScale;
      ctx.beginPath(); ctx.moveTo(wall.a.x, wall.a.y); ctx.lineTo(wall.b.x, wall.b.y); ctx.stroke();
    }
    ctx.strokeStyle = draft ? "#688e71" : "#65482f";
    ctx.lineWidth = draft ? 18 * sceneScale : thickness;
    ctx.beginPath(); ctx.moveTo(wall.a.x, wall.a.y); ctx.lineTo(wall.b.x, wall.b.y); ctx.stroke();
    ctx.strokeStyle = draft ? "#a7c3aa" : "#a87b4e";
    ctx.lineWidth = draft ? 13 * sceneScale : Math.max(4 * sceneScale, thickness - 5 * sceneScale);
    ctx.beginPath(); ctx.moveTo(wall.a.x, wall.a.y); ctx.lineTo(wall.b.x, wall.b.y); ctx.stroke();
    if (!draft && length > 0) {
      ctx.strokeStyle = "rgba(70,46,27,.38)";
      ctx.lineWidth = sceneScale;
      for (let distance = 14 * sceneScale; distance < length; distance += 24 * sceneScale) {
        const x = wall.a.x + dx / length * distance;
        const y = wall.a.y + dy / length * distance;
        ctx.beginPath();
        ctx.moveTo(x - normalX * thickness * 0.28, y - normalY * thickness * 0.28);
        ctx.lineTo(x + normalX * thickness * 0.28, y + normalY * thickness * 0.28);
        ctx.stroke();
      }
    }
    if (selectedWall) {
      for (const { point } of wallHandlePoints(wall)) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 6 * sceneScale, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.strokeStyle = "#40875b";
        ctx.lineWidth = 2 * sceneScale;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawFurniture() {
    const ordered = [
      ...furniture.filter((item) => item.type === "divider"),
      ...furniture.filter((item) => item.type !== "chair" && item.type !== "divider"),
      ...furniture.filter((item) => item.type === "chair")
    ];
    for (const item of ordered) {
      const isSelected = selected?.id === item.id;
      if (item.type === "table") drawTable(item, isSelected);
      else if (item.type === "chair") drawChair(item, isSelected);
      else if (item.type === "divider") drawDivider(item, isSelected);
      else drawCounter(item, isSelected);
    }
  }

  function drawTable(table, isSelected) {
    ctx.save();
    ctx.translate(table.x, table.y);
    ctx.rotate(table.rotation);
    if (table.shape === "round") {
      if (isSelected) {
        ctx.strokeStyle = "#469366";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(0, 0, table.w / 2 + 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = "#6b4d34";
      ctx.beginPath();
      ctx.ellipse(0, 3, table.w * 0.3, table.h * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#b88b58";
      ctx.beginPath();
      ctx.arc(0, 0, table.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#765537";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = "#d6b581";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, table.w / 2 - 4, 0, Math.PI * 2);
      ctx.stroke();
      for (const [offset, curve] of [[-12, 4], [-4, -5], [6, 3], [13, -2]]) {
        ctx.beginPath();
        ctx.ellipse(offset, curve, 2.2, 18, offset * 0.025, -1.15, 1.15);
        ctx.stroke();
      }
      ctx.strokeStyle = "#a57849";
      ctx.lineWidth = 1;
      for (const offset of [-21, -7, 8, 21]) {
        ctx.beginPath();
        ctx.moveTo(offset, -9);
        ctx.lineTo(offset + (offset % 2 ? 2 : -1), 9);
        ctx.stroke();
      }
      ctx.fillStyle = "#f0d7a8";
      ctx.beginPath();
      ctx.arc(0, 0, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (isSelected) {
      ctx.strokeStyle = "#469366";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-table.w / 2 - 8, -table.h / 2 - 8, table.w + 16, table.h + 16);
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#c7b393";
    roundedRect(-table.w / 2 + 8, -table.h / 2 + 8, table.w - 16, table.h - 16, 4, "#c6b494");
    ctx.fillStyle = "#f4ead7";
    roundedRect(-table.w / 2, -table.h / 2, table.w, table.h, 7, "#f3eadb");
    ctx.strokeStyle = "#d8c9b0";
    ctx.lineWidth = 1;
    roundedRectStroke(-table.w / 2, -table.h / 2, table.w, table.h, 7);
    for (const x of [-20, 20]) {
      ctx.fillStyle = "#e7dac4";
      roundedRect(x - 10, -17, 20, 34, 3, "#e7dac4");
      ctx.beginPath(); ctx.arc(x, 0, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#fffdf8"; ctx.fill();
      ctx.strokeStyle = "#d7cdbb"; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, 0, 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = "#ebe4d8"; ctx.stroke();
      ctx.fillStyle = "#789578";
      ctx.beginPath(); ctx.arc(x, 0, 1.7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#a7a18f"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 13, -5); ctx.lineTo(x - 13, 5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 13, -5); ctx.lineTo(x + 13, 5); ctx.stroke();
      ctx.fillStyle = "#f7f5ed";
      ctx.beginPath(); ctx.arc(x + 14, -13, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#d7cdbb"; ctx.stroke();
    }
    ctx.fillStyle = "#d7e0d1";
    ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#62866a";
    ctx.beginPath(); ctx.arc(-2, -2, 2.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(2, 1, 2.3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawChair(chair, isSelected) {
    ctx.save();
    ctx.translate(chair.x, chair.y);
    ctx.rotate(chair.rotation || 0);
    const size = chair.size || 1;
    ctx.scale(size, size);
    if (isSelected) {
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.strokeStyle = "#469366"; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.strokeStyle = "#302a23";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-7, -1); ctx.lineTo(-7, 8);
    ctx.moveTo(7, -1); ctx.lineTo(7, 8);
    ctx.moveTo(-7, 6); ctx.lineTo(7, 6);
    ctx.stroke();
    ctx.fillStyle = "#292521";
    roundedRect(-9, -10, 18, 7, 3, "#292521");
    ctx.fillStyle = "#4a3428";
    roundedRect(-8, -4, 16, 11, 4, "#4a3428");
    ctx.strokeStyle = "#211d19"; ctx.lineWidth = 0.8;
    roundedRectStroke(-8, -4, 16, 11, 4);
    ctx.strokeStyle = "#72533a";
    ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(5, -2); ctx.stroke();
    ctx.restore();
  }

  function drawCounter(counter, isSelected) {
    ctx.save();
    ctx.translate(counter.x, counter.y);
    ctx.rotate(counter.rotation);
    if (isSelected) {
      ctx.strokeStyle = "#469366"; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
      ctx.strokeRect(-counter.w / 2 - 7, -counter.h / 2 - 7, counter.w + 14, counter.h + 14);
      ctx.setLineDash([]);
    }
    ctx.shadowColor = "#4e64541c"; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    roundedRect(-counter.w / 2, -counter.h / 2, counter.w, counter.h, 7, "#78937e");
    ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.fillStyle = "#96ae9a";
    roundedRect(-counter.w / 2 + 8, -counter.h / 2 + 5, counter.w - 16, 9, 3, "#9aaf9b");
    ctx.fillStyle = "#fff";
    ctx.font = "700 8px 'DM Sans', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("FOOD COUNTER", 0, 5);
    ctx.restore();
  }

  function drawDivider(divider, isSelected) {
    ctx.save();
    ctx.translate(divider.x, divider.y);
    ctx.rotate(divider.rotation);
    if (isSelected) {
      ctx.strokeStyle = "#469366";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-divider.w / 2 - 7, -divider.h / 2 - 8, divider.w + 14, divider.h + 16);
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#735a43";
    roundedRect(-divider.w / 2 + 10, -3, divider.w - 20, 8, 3, "#735a43");
    ctx.fillStyle = "#b69168";
    roundedRect(-divider.w / 2, -divider.h / 2, divider.w, divider.h, 4, "#b69168");
    ctx.strokeStyle = "#8f7252";
    ctx.lineWidth = 1;
    roundedRectStroke(-divider.w / 2, -divider.h / 2, divider.w, divider.h, 4);
    ctx.strokeStyle = "#ddc09a";
    ctx.lineWidth = 1;
    for (let x = -divider.w / 2 + 12; x < divider.w / 2 - 5; x += 12) {
      ctx.beginPath(); ctx.moveTo(x, -5); ctx.lineTo(x, 5); ctx.stroke();
    }
    for (const x of [-divider.w / 2 + 18, divider.w / 2 - 18]) {
      ctx.fillStyle = "#806348";
      roundedRect(x - 4, divider.h / 2 - 1, 8, 6, 2, "#806348");
    }
    ctx.restore();
  }

  function drawAgents() {
    if (!sim) return;
    for (const customer of sim.customers) {
      if (customer.state === "done") continue;
      drawAgent(customer, "customer");
    }
    for (const waiter of sim.waiters) drawAgent(waiter, "waiter");
  }

  function drawAgent(agent, type) {
    const waiter = type === "waiter";
    const fill = waiter ? "#e7ad5c" : agent.color;
    const scale = sceneScale;
    ctx.save();
    ctx.shadowColor = "#22352928";
    ctx.shadowBlur = 5 * scale;
    ctx.shadowOffsetY = 2 * scale;
    ctx.beginPath(); ctx.arc(agent.x, agent.y, 9 * scale, 0, Math.PI * 2);
    ctx.fillStyle = "#fff"; ctx.fill();
    ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.beginPath(); ctx.arc(agent.x, agent.y, 6.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = fill; ctx.fill();
    if (waiter) {
      ctx.fillStyle = "#fff6e5";
      ctx.fillRect(agent.x + 3.5 * scale, agent.y - 4.5 * scale, 5 * scale, 1.8 * scale);
      ctx.beginPath(); ctx.arc(agent.x + 6 * scale, agent.y - 4.5 * scale, 2.5 * scale, Math.PI, 0); ctx.strokeStyle = "#fff6e5"; ctx.lineWidth = scale; ctx.stroke();
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(agent.x - 2 * scale, agent.y - scale, scale, 0, Math.PI * 2); ctx.arc(agent.x + 2 * scale, agent.y - scale, scale, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.8 * scale; ctx.beginPath(); ctx.arc(agent.x, agent.y + scale, 2 * scale, .2, 2.9); ctx.stroke();
    }
    if (agent.state === "waitingFood" || agent.state === "queued") {
      ctx.beginPath(); ctx.arc(agent.x + 9 * scale, agent.y - 9 * scale, 5 * scale, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
      ctx.fillStyle = agent.state === "queued" ? "#cf8955" : "#dcaa4f";
      ctx.font = `700 ${7 * scale}px 'DM Sans', sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(agent.state === "queued" ? "…" : "•", agent.x + 9 * scale, agent.y - 9 * scale);
    }
    ctx.restore();
  }

  function roundedRect(x, y, width, height, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
  }

  function roundedRectStroke(x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.stroke();
  }

  function updateRangeLabels() {
    const arrival = Number(byId("arrivalInput").value);
    const spread = 0.15 + ((arrival - 1) / 9) * 0.85;
    byId("arrivalValue").textContent = `${Math.round(spread * 100)}% of open hours`;
    byId("diningValue").textContent = `${byId("diningInput").value} sec`;
  }

  document.querySelectorAll(".tool-button").forEach((button) => button.addEventListener("click", () => setTool(button.dataset.tool)));
  byId("addTable").addEventListener("click", () => addFurniture("table"));
  byId("addChair").addEventListener("click", () => addFurniture("chair"));
  byId("addDivider").addEventListener("click", () => addFurniture("divider"));
  byId("addWallPlank").addEventListener("click", addWallPlank);
  byId("rotateButton").addEventListener("click", rotateSelected);
  byId("deleteButton").addEventListener("click", deleteSelected);
  byId("playButton").addEventListener("click", () => sim?.running ? finishService() : createRun());
  byId("restartButton").addEventListener("click", () => {
    sim = null;
    byId("resultsSection").hidden = true;
    byId("playButton").innerHTML = "<span>▶</span> Start service";
    byId("restartButton").hidden = true;
    byId("floorSubtitle").textContent = "BUILD YOUR LAYOUT";
    byId("heatToggle").checked = false;
    byId("heatLegend").hidden = true;
    setStatus("Ready to design", "Drag furniture to get started");
    draw();
  });
  byId("arrivalInput").addEventListener("input", updateRangeLabels);
  byId("diningInput").addEventListener("input", updateRangeLabels);
  byId("daysInput").addEventListener("change", () => {
    const input = byId("daysInput");
    input.value = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(Number(input.value) || Number(input.min))));
  });
  byId("heatToggle").addEventListener("change", () => {
    byId("heatLegend").hidden = !byId("heatToggle").checked;
    draw();
  });
  document.querySelectorAll("[data-step]").forEach((button) => button.addEventListener("click", () => {
    const input = byId(button.dataset.step === "customers" ? "customersInput" : "waitersInput");
    const max = Number(input.max);
    const min = Number(input.min);
    input.value = Math.max(min, Math.min(max, Number(input.value) + Number(button.dataset.delta)));
  }));
  ["customersInput", "waitersInput"].forEach((id) => byId(id).addEventListener("change", () => {
    const input = byId(id);
    input.value = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(Number(input.value) || Number(input.min))));
  }));
  byId("clearPathsButton").addEventListener("click", () => {
    customerRoute.length = 0;
    waiterRoute.length = 0;
    draw();
  });
  byId("zoomIn").addEventListener("click", () => { zoom = Math.min(1.3, +(zoom + 0.1).toFixed(1)); byId("zoomLabel").textContent = `${Math.round(zoom * 100)}%`; draw(); });
  byId("zoomOut").addEventListener("click", () => { zoom = Math.max(0.8, +(zoom - 0.1).toFixed(1)); byId("zoomLabel").textContent = `${Math.round(zoom * 100)}%`; draw(); });
  byId("floorPlanInput").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setStatus("Unsupported floor plan", "Choose a PNG, JPG or WEBP image.");
      event.target.value = "";
      return;
    }
    const image = new Image();
    const imageUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(imageUrl);
      resizeSceneForFloorImage(image);
      event.target.value = "";
      draw();
      setStatus("Floor plan uploaded", "Previous furniture, walls and routes were cleared. Add wall planks and place your layout.");
    };
    image.onerror = () => {
      URL.revokeObjectURL(imageUrl);
      setStatus("Could not load floor plan", "Try a different PNG, JPG or WEBP image.");
      event.target.value = "";
    };
    image.src = imageUrl;
  });
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("pointercancel", handlePointerUp);
  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const route = activeTool === "waiterPath" ? waiterRoute : customerRoute;
    if ((activeTool === "waiterPath" || activeTool === "customerPath") && route.length) route.pop();
    draw();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() === "r" && !event.target.matches("input")) rotateSelected();
    if ((event.key === "Delete" || event.key === "Backspace") && !event.target.matches("input")) deleteSelected();
    if (event.key === "Escape" && activeTool !== "select") setTool("select");
  });
  byId("helpButton").addEventListener("click", () => byId("helpDialog").showModal());
  byId("closeHelp").addEventListener("click", () => byId("helpDialog").close());
  byId("gotItButton").addEventListener("click", () => byId("helpDialog").close());

  const observer = new ResizeObserver(draw);
  observer.observe(canvasWrap);
  initializeRoom();
  loadBaseFloorPlan();
  updateRangeLabels();
  draw();
})();
