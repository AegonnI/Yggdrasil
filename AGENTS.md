# Project Yggdrasil

Read docs/VISION.md, ARCHITECTURE.md, DATA_MODEL.md, UX.md, ROADMAP.md and DECISIONS.md before substantial work. Repository documentation is long-term project memory; update affected documents in the same change as behavior or architecture.

- Prioritize rapid depth-first mindmap entry, data integrity, extensibility, performance, then extra features.
- Empty people are valid data. Their cards must contain no placeholder or invented name.
- Domain data must not depend on card text, coordinates, colors or viewport filters.
- Preserve ordered children, optional international name components, partial dates and explicit alive/dead/unknown status. Never persist computed age.
- Every persisted format has schemaVersion. Retain migration fixtures and tests; never silently overwrite a newer schema. Back up original bytes before migration or overwrite.
- Keep domain, persistence, layout, presentation and input responsibilities separate. Avoid premature universal engines and unrequested subsystems.
- Current schema is v7. Unspecified descent is stored separately from direct parenthood; never invent generations or include these links in parent ages, suffix generations or blood percentages. Sex is explicit and never inferred from names or secondary-parent links. Child creation copies the creating parent's house only as an editable default. Creating a newly discovered primary parent copies the child's house as an editable default and never replaces an existing primary parent.
- Auto suffixes derive from same given name + house across the full project, genealogical generation, then birth and creation order; filters must not renumber people. Preserve old manual suffixes.
- Dates may omit year and may be ranges or alternatives. Never invent calendar components; report exclusions in statistics.
- Layout operates on visiblePeople and reruns on filters. Drag changes view.childOrder, never genealogy. Secondary-parent relayout retains selected screen position.
- Pan, zoom, fit and camera focus are navigation: they never mark the project dirty or create undo/recovery solely for camera movement. Explicit saving may retain the current camera. Dragging cards remains an edit.
- Tab repeatedly adds children to the selected parent; Shift+Tab adds and descends.
- Statistics use visiblePeople (projection intersected with house filter), never viewport bounds. Separate live age and age at death; label estimates and excluded records.
- Run npm run check, npm test and npm run build after substantive code changes. Desktop smoke test: npm run smoke. Record limitations honestly.
- Fantasy year calendars/eras and local image media are explicitly authorized by the user. Dates keep a canonical chronology; calendar switching must not change stored years or computed ages. Keep historical date behavior when fantasy mode is disabled. Do not introduce cloud, GEDCOM, AI, collaboration, audio/video or a broader media subsystem in this stage.
