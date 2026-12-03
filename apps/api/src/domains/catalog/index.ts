/** Public API of the catalog domain. Other domains must import from here only. */
export { CatalogController } from './catalog.controller.js';
export { SQL_BRANCH_FOR_UPDATE, SQL_BRANCHES_ALL, SQL_BRANCHES_ACTIVE, toBranch, type BranchRow } from './branches.js';
