<!-- The deck's join code: the QR code the server draws (join.svg) and the link it holds. -->
<script lang="ts">
  import { isShared, joinInfo } from './registry.ts';

  let { size = 480 }: { size?: number } = $props();
  const join = joinInfo();
</script>

<!-- A share link never opens a room, so its page shows no join code, nor a place for one. -->
{#if !isShared()}
  <figure class="tobos-join">
    {#if join}
      <img src={join.qr} alt="QR code for {join.link}" width={size} height={size} />
      <figcaption>{join.link}</figcaption>
    {:else}
      <div class="tobos-join-none" style:width="{size}px" style:height="{size}px"></div>
      <figcaption>The join code appears here once the deck has a poll.</figcaption>
    {/if}
  </figure>
{/if}

<style>
  .tobos-join {
    margin: 0;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4em;
  }
  img {
    display: block;
    image-rendering: pixelated;
  }
  .tobos-join-none {
    border: 4px dashed currentColor;
    opacity: 0.3;
  }
  figcaption {
    font: inherit;
    white-space: nowrap;
  }
</style>
