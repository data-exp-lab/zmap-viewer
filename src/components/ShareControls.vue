<script setup lang="ts">
import { computed, ref } from 'vue';
import { renderSVG } from 'uqr';
import type { PeerView, ViewSource } from '../share/session';

const props = defineProps<{
  /** The follower link while sharing, else null. */
  link: string | null;
  peers: PeerView[];
  active: ViewSource;
}>();
const emit = defineEmits<{ start: []; stop: []; select: [source: ViewSource] }>();

const open = ref(false);
const copied = ref(false);

const qrSvg = computed(() => (props.link ? renderSVG(props.link, { border: 2 }) : ''));
const localOnly = computed(() => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));

function toggle(): void {
  if (!props.link) emit('start');
  open.value = !open.value || !props.link;
}

async function copy(): Promise<void> {
  if (!props.link) return;
  await navigator.clipboard.writeText(props.link);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

function stop(): void {
  open.value = false;
  emit('stop');
}

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';
</script>

<template>
  <div class="share">
    <div v-if="link && peers.length" class="views" role="radiogroup" aria-label="Viewpoint">
      <button
        type="button"
        class="view self"
        :class="{ active: active === 'self' }"
        role="radio"
        :aria-checked="active === 'self'"
        title="Your own view"
        @click="emit('select', 'self')"
      >
        You
      </button>
      <button
        v-for="p in peers"
        :key="p.id"
        type="button"
        class="view"
        :class="{ active: active === p.id, idle: !p.hasCamera }"
        :style="{ background: p.color }"
        role="radio"
        :aria-checked="active === p.id"
        :title="p.hasCamera ? `View from ${p.name}` : `${p.name} (no view yet)`"
        @click="emit('select', p.id)"
      >
        {{ initials(p.name) }}
      </button>
    </div>
    <button type="button" class="toggle" :class="{ live: link }" :title="link ? 'Sharing: show link' : 'Share viewpoints'" @click="toggle">
      <span class="dot"></span>{{ link ? `Shared · ${peers.length}` : 'Share' }}
    </button>
    <div v-if="open && link" class="popover">
      <div class="qr" v-html="qrSvg"></div>
      <p class="hint">Scan to follow along and share your viewpoint. Only the camera and scene settings are shared, never the data.</p>
      <p v-if="localOnly" class="warn">
        This page is on localhost, which other devices cannot reach. Open it with <code>npm run dev:share</code> on
        your network address.
      </p>
      <div class="actions">
        <button type="button" @click="copy">{{ copied ? 'Copied' : 'Copy link' }}</button>
        <button type="button" @click="stop">Stop sharing</button>
        <button type="button" class="close" @click="open = false">Close</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.share {
  position: absolute;
  right: 0.75rem;
  bottom: 0.75rem;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8rem;
}
.views {
  display: flex;
  gap: 0.3rem;
  padding: 0.2rem;
  border-radius: 999px;
  background: rgba(20, 20, 24, 0.7);
}
.view {
  min-width: 1.7rem;
  height: 1.7rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  border: 2px solid transparent;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.75;
}
.view.self {
  background: #444;
}
.view.idle {
  opacity: 0.4;
}
.view.active {
  border-color: #fff;
  opacity: 1;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.7rem;
  border-radius: 999px;
  border: none;
  background: rgba(20, 20, 24, 0.7);
  color: #ccc;
  font: inherit;
  cursor: pointer;
}
.toggle .dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 50%;
  background: #777;
}
.toggle.live .dot {
  background: #6d6;
}
.popover {
  position: absolute;
  right: 0;
  bottom: calc(100% + 0.5rem);
  width: 15rem;
  padding: 0.7rem;
  border-radius: 6px;
  background: rgba(20, 20, 24, 0.95);
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.qr {
  background: #fff;
  border-radius: 4px;
  padding: 0.3rem;
  line-height: 0;
}
.qr :deep(svg) {
  width: 100%;
  height: auto;
}
.hint,
.warn {
  margin: 0;
}
.warn {
  color: #fc6;
}
.actions {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}
.close {
  margin-left: auto;
}
</style>
