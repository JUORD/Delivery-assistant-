# Offline Demo Source

The `demo-catalog` provider is a deterministic offline fixture used to validate the resource-search pipeline.

## What it does

- Returns two static metadata fixtures: one GLB model and one PNG image.
- Filters by requested resource type and basic description terms.
- Passes all results through `createResourceSourceAdapter` before they reach the coordinator.
- Uses the reserved `.invalid` domain so fixture URLs cannot be mistaken for production download hosts.

## What it does not do

- It does not access the internet.
- It does not verify that a file exists.
- It does not download or open files.
- It is not a production search provider.

## Integration path

`ResourceRequest → demo provider → source adapter validation → search coordinator → SearchCoordinatorResult`

This source is intentionally isolated. Real providers must wait until the URL resolution/fetch layer, DNS/IP checks, redirect validation, response-size limits, and download approval pipeline are implemented.
