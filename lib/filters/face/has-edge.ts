import { Matrix4 } from "../../math/matrix4.js";
import { Edge, Face } from "../../common/shapes.js";
import { FilterBase, applyFilterStages } from "../filter-base.js";
import { FilterBuilderBase } from "../filter-builder-base.js";
import { sameList } from "../../helpers/same-list.js";

export class HasEdgeFilter extends FilterBase<Face> {
  constructor(private edgeFilterBuilders: FilterBuilderBase<Edge>[]) {
    super();
  }

  match(shape: Face): boolean {
    const edges = shape.getEdges();

    return this.edgeFilterBuilders.every(builder =>
      applyFilterStages(edges, builder.getFilters()).length > 0
    );
  }

  compareTo(other: HasEdgeFilter): boolean {
    if (!sameList(this.edgeFilterBuilders, other.edgeFilterBuilders, (a, b) => a.equals(b))) {
      return false;
    }
    return true;
  }

  transform(matrix: Matrix4): HasEdgeFilter {
    const transformed = this.edgeFilterBuilders.map(builder => builder.transform(matrix));
    return new HasEdgeFilter(transformed);
  }
}

export class NotHasEdgeFilter extends FilterBase<Face> {
  constructor(private edgeFilterBuilders: FilterBuilderBase<Edge>[]) {
    super();
  }

  match(shape: Face): boolean {
    const edges = shape.getEdges();

    return !this.edgeFilterBuilders.every(builder =>
      applyFilterStages(edges, builder.getFilters()).length > 0
    );
  }

  compareTo(other: NotHasEdgeFilter): boolean {
    if (!sameList(this.edgeFilterBuilders, other.edgeFilterBuilders, (a, b) => a.equals(b))) {
      return false;
    }
    return true;
  }

  transform(matrix: Matrix4): NotHasEdgeFilter {
    const transformed = this.edgeFilterBuilders.map(builder => builder.transform(matrix));
    return new NotHasEdgeFilter(transformed);
  }
}
