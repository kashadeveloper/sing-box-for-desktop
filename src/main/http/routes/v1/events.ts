import { ApiEvents, type ApiEventStream } from "../../apiEvents";
import type { ApiStateSource } from "../../apiState";
import type { V1ApiEvent } from "./contracts";

export function createV1ApiEvents(source: ApiStateSource): ApiEventStream {
  return new ApiEvents<V1ApiEvent>({
    source,
    format: (snapshot) => ({ type: "state", data: snapshot }),
  });
}
