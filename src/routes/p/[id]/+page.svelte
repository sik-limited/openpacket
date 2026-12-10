<script lang="ts">
  import Editor from '#lib/Editor.svelte'
  let { data } = $props()
</script>

{#key data.project.id}<Editor initial={data.project} first={data.slide} />{/key}
