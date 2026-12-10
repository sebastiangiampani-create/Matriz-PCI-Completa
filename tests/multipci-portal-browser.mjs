// Portal vigente sin iframe. Las pruebas de acceso/administración se conservan en
// aplicacion-v2-admin-browser.mjs y pci-nueva-escuela-browser.mjs; el desarrollo
// y los planes por modalidad se verifican en aplicacion-v2-browser.mjs.
import {probarPortalNativo} from './portal-nativo-e2e.mjs';
await probarPortalNativo('multipci');
