<script module lang="ts">
  import type { Beat } from '@tobos/present';

  // Two pages of dots, the last one clamped full: 6–13.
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
