import { useRef, useEffect } from 'react'
import mapboxgl from 'mapbox-gl'

import 'mapbox-gl/dist/mapbox-gl.css'

import './App.css'

function App() {
  const mapContainerRef = useRef(null)

  useEffect(() => {
    const map = new mapboxgl.Map({
      accessToken: 'This is a placeholder for your Mapbox access token. Replace it with your actual token.',
      container: mapContainerRef.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [-98.5795, 39.8283],
      zoom: 3,
    })

    map.on('error', (event) => {
      console.error('Mapbox map error:', event.error)
    })

    return () => {
      map.remove()
    }
  }, [])

  return (
    <main className="app">
      <div id="map-container" ref={mapContainerRef} />
    </main>
  )
}

export default App