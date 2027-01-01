---
id: api/types/view-feature
title: ViewFeature
summary: "A feature of a view's model, for naming its geometry: `front.feature('Boss')`."
tags: [api, type, interface]
symbols: [ViewFeature]
---
# ViewFeature

```ts
interface ViewFeature {
  startEdges(...args: (number | EdgeFilter)[]): ViewReference;
  endEdges(...args: (number | EdgeFilter)[]): ViewReference;
  sideEdges(...args: (number | EdgeFilter)[]): ViewReference;
  capEdges(...args: (number | EdgeFilter)[]): ViewReference;
  internalEdges(...args: (number | EdgeFilter)[]): ViewReference;
  boundaryEdges(...args: (number | EdgeFilter)[]): ViewReference;
  edges(...args: (number | EdgeFilter)[]): ViewReference;
  startFaces(...args: (number | FaceFilter)[]): ViewReference;
  endFaces(...args: (number | FaceFilter)[]): ViewReference;
  sideFaces(...args: (number | FaceFilter)[]): ViewReference;
  capFaces(...args: (number | FaceFilter)[]): ViewReference;
  internalFaces(...args: (number | FaceFilter)[]): ViewReference;
  bendFaces(...args: (number | FaceFilter)[]): ViewReference;
  faces(...args: (number | FaceFilter)[]): ViewReference;
}
```

A feature of a view's model, for naming its geometry:
`front.feature('Boss')`. It answers the feature's own bucket accessors —
`startEdges`, `endEdges`, `sideEdges`, `startFaces`, `endFaces`,
`sideFaces`, `capFaces`, `internalFaces` and the rest, the buckets a
custom feature declares included — with the indices and filters they take
in a part file, each returning a {@link ViewReference}. Read-only: there
is nothing else on it.

## Methods

### `startEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `endEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `sideEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `capEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `internalEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `boundaryEdges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `edges()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] |  *(optional)* |

### `startFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `endFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `sideFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `capFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `internalFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `bendFaces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |

### `faces()`

**Returns**: [[api/types/view-reference]].

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] |  *(optional)* |
