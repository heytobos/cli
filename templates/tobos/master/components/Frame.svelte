<!-- The root of every layout: the stage-sized box, with the guides drawn over it. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Guides from './Guides.svelte';

  let { tone = 'paper', children }: { tone?: 'paper' | 'dark' | 'soft'; children?: Snippet } =
    $props();
</script>

<div class="frame tone-{tone}">
  {@render children?.()}
  <Guides />
</div>

<style>
  .frame {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--stage-paper);
    color: var(--stage-ink);
  }
  /* The palette turned over, for everything in the frame (tokens.css). */
  .tone-dark {
    --stage-paper: var(--stage-dark);
    --stage-ink: var(--stage-dark-ink);
    --stage-accent: var(--stage-dark-ink);
    --stage-muted: var(--stage-dark-muted);
    --stage-rule: var(--stage-dark-rule);
    --stage-soft: var(--stage-dark-soft);
    background: var(--stage-paper);
    color: var(--stage-ink);
  }
  .tone-soft {
    background: var(--stage-soft);
  }
</style>
