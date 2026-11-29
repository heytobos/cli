<script module lang="ts">
  import type { Beat } from '@tobos/present';

  // Three pages of dots in a share link's contents (share-contents.spec.ts), its step in sight.
  export const beats: Beat[] = [
    { id: 's1' },
    { id: 's2' },
    { id: 's3' },
    { id: 's4' },
    { id: 's5' },
    { id: 's6' },
    { id: 's7' },
    { id: 's8' },
    { id: 's9' },
    { id: 's10' },
    { id: 's11' },
    { id: 's12' },
    { id: 's13' },
    { id: 's14' },
    { id: 's15' },
    { id: 's16' },
    { id: 's17' },
    { id: 's18' },
    { id: 's19' },
    { id: 's20' },
    { id: 's21' },
    { id: 's22' },
    { id: 's23' },
    { id: 's24' },
  ];
</script>

<script lang="ts">
  import { Blank } from '../master/index.ts';

  let { index = 0 }: { index?: number } = $props();
</script>

<Blank>
  <p>Step {index + 1}</p>
</Blank>

<style>
  p {
    display: grid;
    place-items: center;
    height: 100%;
    font-size: 96px;
  }
</style>
