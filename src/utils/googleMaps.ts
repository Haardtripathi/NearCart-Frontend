// One place for the loader options: loading Google Maps twice with different options throws.
export const GOOGLE_MAPS_API_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''

export const GOOGLE_MAPS_LOADER_OPTIONS = {
  id: 'nearkart-google-maps',
  googleMapsApiKey: GOOGLE_MAPS_API_KEY,
}
