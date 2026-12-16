import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './isocost/AtlasApp';
import './isocost/atlas.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
