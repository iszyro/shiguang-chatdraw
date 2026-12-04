// This function is injected into the sandbox, so it must not use module state.
function installPreviewGestures() {
  let gesture: {
    id: number;
    startY: number;
    lastY: number;
    dragging: boolean;
    containers: HTMLElement[];
  } | null = null;
  let suppressClick = false;
  const root = document.documentElement;
  const finish = () => {
    if (!gesture) return;
    suppressClick = gesture.dragging;
    const id = gesture.id;
    gesture = null;
    delete root.dataset.previewDragging;
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
  };
  document.addEventListener(
    "pointerdown",
    (event) => {
      suppressClick = false;
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        !target ||
        target.closest(
          "input, textarea, select, [contenteditable]:not([contenteditable=false])",
        )
      )
        return;
      const containers: HTMLElement[] = [];
      for (let el: Element | null = target; el; el = el.parentElement) {
        if (
          el instanceof HTMLElement &&
          /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight
        )
          containers.push(el);
      }
      const scroller = document.scrollingElement;
      if (scroller instanceof HTMLElement && !containers.includes(scroller))
        containers.push(scroller);
      gesture = {
        id: event.pointerId,
        startY: event.clientY,
        lastY: event.clientY,
        dragging: false,
        containers,
      };
    },
    true,
  );
  document.addEventListener(
    "pointermove",
    (event) => {
      if (!gesture || event.pointerId !== gesture.id) return;
      if (!(event.buttons & 1)) {
        finish();
        return;
      }
      if (!gesture.dragging) {
        if (Math.abs(event.clientY - gesture.startY) < 6) return;
        gesture.dragging = true;
        root.dataset.previewDragging = "true";
        root.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      let remaining = gesture.lastY - event.clientY;
      gesture.lastY = event.clientY;
      for (const container of gesture.containers) {
        const before = container.scrollTop;
        // Immediate movement must also work in templates with smooth scrolling.
        container.scrollTo({ top: before + remaining, behavior: "instant" });
        remaining -= container.scrollTop - before;
        if (Math.abs(remaining) < 1) break;
      }
    },
    { capture: true, passive: false },
  );
  document.addEventListener("pointerup", finish, true);
  document.addEventListener("pointercancel", finish, true);
  document.addEventListener(
    "dragstart",
    (event) => {
      if (gesture) event.preventDefault();
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

export function previewDocument(html: string) {
  const styles = `<style data-preview-scrollbars>
    html,*{scrollbar-width:none!important}
    ::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}
    html,body{cursor:grab}
    html[data-preview-dragging],html[data-preview-dragging] *{cursor:grabbing!important;user-select:none!important}
  </style>`;
  // Append to the document rather than matching head tags inside user scripts.
  return `${html}${styles}<script data-preview-gestures>(${installPreviewGestures.toString()})();</script>`;
}
