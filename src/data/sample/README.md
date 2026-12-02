# Sample dataset: smartphone supply chain

**Synthetic demo data.** Every entity, name, link and attribute in this folder is invented for demonstration. The dataset does not describe any real company, brand, product, person or supply-chain operation, and it makes no claim about real quantities, capacities or lead times.

## Files

- `entities.csv`: columns `id`, `type`, `name`, `description`, `data_label`.
- `relationships.csv`: columns `source id`, `destination id`, `relationship type`, `relationship id`, `data_label`.

Both files are plain importer input (Mode A). They are not imported by application code. The `data_label` column on every row reads `Synthetic demo data`.

## Shape

45 entities in layers and 75 relationships. Flow runs from raw material suppliers, through component and part suppliers, assembly facilities, warehouses and distribution centres, to retail destinations. Product entities connect to the facilities that make, assemble or store them.

Products are leaves of the flow. They have incoming `manufactures`, `assembles` and `stores` edges only, and retail destinations are reached through warehouses and distribution centres without passing through a product. A disruption therefore never propagates downstream from a product, and an outage at a warehouse does not remove anything upstream of a product. The `manufactures` edge means a component manufacturer builds a major part of the product. It does not mean the manufacturer builds the whole product. The same component manufacturers also supply the assembly facilities.

## Allowed type pairs

| Source type            | Relationship type | Destination type                                                                                       |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------ |
| Raw material supplier  | supplies          | Component manufacturer, Display supplier, Battery supplier, Processor supplier, Camera module supplier |
| Component manufacturer | supplies          | Assembly facility                                                                                      |
| Display supplier       | supplies          | Assembly facility                                                                                      |
| Battery supplier       | supplies          | Assembly facility                                                                                      |
| Processor supplier     | supplies          | Assembly facility                                                                                      |
| Camera module supplier | supplies          | Assembly facility                                                                                      |
| Component manufacturer | manufactures      | Product                                                                                                |
| Assembly facility      | assembles         | Product                                                                                                |
| Assembly facility      | delivers          | Warehouse                                                                                              |
| Warehouse              | stores            | Product                                                                                                |
| Warehouse              | distributes       | Distribution centre                                                                                    |
| Distribution centre    | delivers          | Retail destination                                                                                     |

## Designed conditions

- Two alternative suppliers: component manufacturer `cm-02` is supplied by `rm-01` (ore) and `rm-04` (metals), two alternative sources of the raw material for hinge parts. `rm-03` (lithium) supplies only battery suppliers.
- Single source: `ps-03` is the only processor supplier of assembly facility `af-02`.
- Multiple suppliers of one type: `af-01` is fed by battery suppliers `bs-01` and `bs-02`.
- Multi-hop path of 5 edges: `rm-01`, `ds-01`, `af-01`, `wh-01`, `dc-01`, `rd-01`.
- Single source: `cs-01` is the only camera module supplier of both `af-01` and `af-02`. `af-03` has two, `cs-02` and `cs-03`.
- Concentration: `rm-02` supplies all three processor suppliers and `rm-06` supplies all three camera module suppliers, so one raw material outage removes every source of that part.

## Hand-computed disruption outcomes

Downstream means every entity reachable by following edges forward. A facility is starved when the disabled entity was its only supplier of that type. The rows come from `disruptions.ts`, and `sample.test.ts` checks both the graph results and this table against it. Edit the fixture first, then update the table between the markers to match.

<!-- disruption-table:start -->

| Disabled | Starved facilities | Downstream entities                                                                                                             |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `bs-02`  | `af-02`            | `af-01`, `af-02`, `dc-01` to `dc-03`, `pr-01`, `pr-02`, `rd-01` to `rd-06`, `wh-01`, `wh-02`                                    |
| `bs-01`  | none               | `af-01`, `dc-01` to `dc-03`, `pr-01`, `pr-02`, `rd-01` to `rd-06`, `wh-01`, `wh-02`                                             |
| `ps-03`  | `af-02`            | `af-02`, `dc-02`, `dc-03`, `pr-01`, `pr-02`, `rd-03` to `rd-06`, `wh-02`                                                        |
| `cs-01`  | `af-01`, `af-02`   | `af-01`, `af-02`, `dc-01` to `dc-03`, `pr-01`, `pr-02`, `rd-01` to `rd-06`, `wh-01`, `wh-02`                                    |
| `rm-06`  | none               | `af-01` to `af-03`, `cm-06`, `cs-01` to `cs-03`, `dc-01` to `dc-04`, `pr-01` to `pr-03`, `rd-01` to `rd-08`, `wh-01` to `wh-03` |

<!-- disruption-table:end -->

`rm-06` leaves no starved facility directly because it is not a part supplier. Its effect is on the part suppliers it feeds. `bs-01` starves nothing because `af-01` keeps `bs-02`.
