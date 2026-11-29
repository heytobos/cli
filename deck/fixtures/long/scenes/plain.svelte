<script module lang="ts">
  import type { Beat } from '@tobos/present';

  export const beats: Beat[] = [{ id: 'plain' }];
</script>

<script lang="ts">
  import { Blank } from '../master/index.ts';
</script>

<Blank>
  <p>Plain</p>
</Blank>
