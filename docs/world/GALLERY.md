# World gallery

Every world in `library/worlds/`, one line each: what it is for, and who it is for. Each folder's `thumb.png` is its picker tile.

## OBS stages (the streamer's worlds)

Each of these sits over a transparent background, on top of the streamer's game in OBS. **Streamer.**

- `obs_stage_facecam` ("the OBS world"): an empty stage, with only the contact shadow, plus an invisible box where a streamer's face-cam sits (bottom-right). Its sides are walls and its top is a perch. The companion starts asleep on it. It is offered while OBS is connected, and a saved choice of a retired world loads it.
- `obs_stage_stone` ("the Stone one"): a stone ledge, with the same face-cam box standing on it. It is the one ground style an OBS stage still offers; the grass, cloud, snow, wood and autumn strips were retired on 2026-11-17.

Both worlds come from `tools/world/blender/build_obs_stages.py`. Neither has a season variant.

## What left the library (2026-12-10)

The 11 library atmospheres, the plain `obs_stage`, `test_meadow`, `savanna_clearing`, `desk_nook` and their season variants, `desktop_stage`, and the first avatar worlds `living_room` and `open_walk`. Their authoring sources were moved out of the public repo, not deleted. The lighting choices are the Companion Studio's Dawn, Noon, Dusk and Night, which pick an hour from each world's own `lighting.tintKeys`.
