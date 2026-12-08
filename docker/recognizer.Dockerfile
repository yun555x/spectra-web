# Recognizer image: packages decimer_service.py for any container host
# Build:  docker build -f docker/recognizer.Dockerfile -t spectra-recognizer .
# Run:    docker run -d -p 5001:5001 --name spectra-recognizer --restart unless-stopped spectra-recognizer
# Note: the image is large (TensorFlow plus model, about 1.5 GB);
# the first start downloads the model (about 570 MB)
FROM python:3.11-slim

WORKDIR /app

RUN pip install --no-cache-dir decimer flask

COPY decimer_service.py ./

ENV PYTHONUNBUFFERED=1
ENV HOST=0.0.0.0
EXPOSE 5001

# Cache the model on a volume so a rebuilt container does not download it again
VOLUME ["/root/.data"]

CMD ["python", "decimer_service.py"]
