import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';

const screen = document.querySelector('#screen');
renderCustomersScreen(screen, { customerService: createCustomersService() });
