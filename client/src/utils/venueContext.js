import { createContext, useContext } from 'react';

export const VenueContext = createContext({ slug: null, name: 'Science Express' });
export const useVenue = () => useContext(VenueContext);
export const venuePath = (slug, path = '') => slug ? `/venues/${encodeURIComponent(slug)}${path}` : path || '/';
